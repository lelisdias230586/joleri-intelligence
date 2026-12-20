import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { z } from "zod";
import { verifyMessage, type Address, type Hex } from "viem";
import { CHALLENGE_MS, loginMessage } from "../dapp/signin.js";
import type { Membership } from "./access.js";
import type { Market } from "./market.js";

type Settings = {
  origin: string;
  account: Address;
  membership: (address: Address) => Promise<Membership | null>;
  market: () => Promise<Market>;
  staticDir: string;
  clock?: () => number;
};
type Session = {
  until: number;
  account: Address;
  message?: string;
  verifying?: boolean;
};
const SESSION_MS = 10 * 60_000;
const accountBody = z.strictObject({ account: z.string().length(42) });
const loginBody = z.strictObject({ signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/) });
const COOKIE = "joleri_v22";
const random = () => randomBytes(32).toString("hex");
class Fail extends Error {
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
  }
  status: number;
}
function send(res: ServerResponse, status: number, data: object) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

async function readBody(req: IncomingMessage) {
  if (req.headers["content-type"]?.split(";")[0].trim() !== "application/json") throw new Fail(415, "json");
  const parts: Buffer[] = [];
  let length = 0;
  for await (const part of req) {
    length += part.length;
    if (length > 2048) throw new Fail(413, "size");
    parts.push(part);
  }
  try {
    const body: unknown = JSON.parse(Buffer.concat(parts).toString("utf8"));
    if (typeof body === "object" && body && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch { /* Only a JSON object is allowed. */ }
  throw new Fail(400, "body");
}

export function createPanel(settings: Settings) {
  const { origin, account, membership, market, staticDir } = settings;
  const allowedHost = new URL(origin).host;
  const now = settings.clock ?? Date.now;
  const sessions = new Map<string, Session>();
  const secure = origin.startsWith("https:") ? "; Secure" : "";

  async function api(req: IncomingMessage, res: ServerResponse) {
    if (req.method !== "POST") throw new Fail(405, "method");
    if (req.headers.origin !== origin) throw new Fail(403, "origin");
    const body = await readBody(req);
    const id = req.headers.cookie?.match(/(?:^|;\s*)joleri_v22=([0-9a-f]{64})(?:;|$)/)?.[1] ?? "";
    function cookie(value: string, lifetime: number) {
      res.setHeader("Set-Cookie", COOKIE + "=" + value + "; Path=/api; Max-Age=" +
        Math.floor(lifetime / 1000) + "; HttpOnly; SameSite=Strict" + secure);
    }
    for (const [key, entry] of sessions) if (entry.until <= now()) sessions.delete(key);
    if (req.url === "/api/logout") {
      sessions.delete(id);
      cookie("", 0);
      return send(res, 200, { ok: true });
    }
    if (req.url === "/api/challenge") {
      if (!accountBody.safeParse(body).success || body.account !== account) throw new Fail(403, "account");
      sessions.delete(id);
      if (sessions.size >= 64) throw new Fail(429, "limit");
      const issued = now();
      const nonce = random();
      const key = random();
      const message = loginMessage(origin, account, nonce, issued);
      sessions.set(key, { message, account, until: issued + CHALLENGE_MS });
      cookie(key, CHALLENGE_MS);
      return send(res, 200, { nonce, issued });
    }
    const session = sessions.get(id);
    if (!session || session.verifying) throw new Fail(401, "session");
    const valid = () => sessions.get(id) === session && session.until > now();
    if (req.url === "/api/login") {
      if (!session.message) throw new Fail(401, "session");
      session.verifying = true;
      const input = loginBody.safeParse(body);
      let verified = false;
      // An ordinary externally owned wallet signs only the server's original challenge.
      if (input.success) {
        verified = await verifyMessage({
          address: session.account, message: session.message, signature: input.data.signature as Hex,
        }).catch(() => false);
      }
      const accepted = verified && valid();
      sessions.delete(id);
      if (!accepted) throw new Fail(401, "signature");
      const key = random();
      const until = now() + SESSION_MS;
      sessions.set(key, { account: session.account, until });
      cookie(key, SESSION_MS);
      return send(res, 200, { until });
    }
    if (req.url !== "/api/radar") throw new Fail(404, "missing");
    if (session.message || !accountBody.safeParse(body).success || body.account !== session.account) throw new Fail(401, "session");
    const access = await membership(session.account).catch(() => { throw new Fail(503, "network"); });
    if (!valid()) throw new Fail(401, "session");
    if (!access || access.expiresAt <= now()) throw new Fail(403, "subscription");
    const data = await market().catch(() => { throw new Fail(503, "market"); });
    // The wallet can disconnect or the subscription can expire while external reads are pending.
    if (!valid()) throw new Fail(401, "session");
    if (access.expiresAt <= now()) throw new Fail(403, "subscription");
    return send(res, 200, { access, until: session.until, data });
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'self'; connect-src 'self' https://bsc-testnet-dataseed.bnbchain.org; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'");
    if (req.headers.host !== allowedHost) throw new Fail(403, "host");
    if (req.url?.startsWith("/api/")) return api(req, res);
    if (req.method !== "GET" && req.method !== "HEAD") throw new Fail(405, "method");
    const path = req.url === "/" ? "/index.html" : req.url;
    if (!path || (path !== "/index.html" && !/^\/assets\/[A-Za-z0-9_-]+\.(js|css)$/.test(path))) {
      throw new Fail(404, "missing");
    }
    const data = await readFile(join(staticDir, path.slice(1))).catch(() => { throw new Fail(404, "missing"); });
    const type = path.endsWith(".js") ? "text/javascript" : path.endsWith(".css") ? "text/css" : "text/html";
    res.writeHead(200, { "Content-Type": type + "; charset=utf-8" });
    res.end(req.method === "HEAD" ? undefined : data);
  }

  return createServer({ requestTimeout: 15000, headersTimeout: 10000 }, (req, res) => {
    handle(req, res).catch(e => {
      if (res.headersSent || res.destroyed) return;
      if (e instanceof Fail) send(res, e.status, { code: e.message });
      else send(res, 500, { code: "unavailable" });
    });
  });
}
