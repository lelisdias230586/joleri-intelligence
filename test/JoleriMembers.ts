import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it, type TestContext } from "node:test";
import { type PublicClient, zeroAddress } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { parseSiweMessage } from "viem/siwe";
import { V2 } from "../dapp/joleri.js";
import { CHALLENGE_MS, loginMessage } from "../dapp/signin.js";
import { readMembership, type Membership } from "../server/access.js";
import { createPanel } from "../server/app.js";
import { createMarket, summarize, type Market } from "../server/market.js";

const hour = 3600000;
const end = Date.UTC(2026, 9, 1);
const origin = "http://127.0.0.1:5173";
function candles() {
  return Array.from({ length: 25 }, (_, i) => {
    const t = end - (24 - i) * hour;
    return [t, String(100 + i), String(102 + i), String(99 + i), String(101 + i), "1", t + hour - 1];
  });
}

describe("Joleri market history", () => {
  it("uses only 24 closed UTC hours and changes from the first open to the last close", () => {
    const r = candles();
    r[24][4] = "99999";
    const x = summarize("BTCUSDT", r, end);
    assert.equal(x.closes.length, 24);
    assert.equal(x.close, 124);
    assert.equal(x.high, 125);
    assert.equal(x.low, 99);
    assert.equal(x.change, 24);
  });
  it("rejects incomplete, duplicate, unordered, stale and inconsistent sets", () => {
    const r = candles();
    for (const bad of [r.slice(1), [r[0], ...r], r.toReversed(), [...r.slice(0, 1), ...r.slice(2)]]) {
      assert.throws(() => summarize("ETHUSDT", bad, end));
    }
    assert.throws(() => summarize("ETHUSDT", r, end + 2 * hour));
    for (const value of ["0", "NaN", "", "-1", "9988"]) {
      const bars = candles();
      bars[1][4] = value;
      assert.throws(() => summarize("ETHUSDT", bars, end));
    }
  });
  it("labels missing symbols and caches only data from the same window", async () => {
    let calls = 0;
    let now = end + hour - 100;
    const market = createMarket(async symbol => {
      calls++;
      if (symbol === "BNBUSDT") throw Error();
      return candles();
    }, () => now);
    const [a, b] = await Promise.all([market(), market()]);
    assert.equal(calls, 3);
    assert.deepEqual(a, b);
    assert.equal(a.series.length, 2);
    assert.deepEqual(a.unavailable, ["BNBUSDT"]);
    now += 100;
    assert.equal((await market()).end, end + hour);
    assert.equal(calls, 6);
  });
  it("does not publish a report if all sources are unavailable", async () => {
    await assert.rejects(createMarket(async () => [], () => end)(), /Sem séries/);
  });
});

describe("Joleri server subscription lookup", () => {
  const time = BigInt(end / 1000);
  function reader(status: unknown[], opts: { token?: string; chain?: number; age?: bigint } = {}) {
    return {
      getChainId: async () => opts.chain ?? 97,
      getBlock: async () => ({ number: 42n, timestamp: time - (opts.age ?? 0n) }),
      readContract: async (req: { blockNumber: bigint; functionName: string; args: string[]; address: string }) => {
        assert.equal(req.blockNumber, 42n);
        assert.equal(req.address, V2.access);
        if (req.functionName === "jolr") return opts.token ?? V2.token;
        assert.equal(req.functionName, "accessStatus");
        assert.deepEqual(req.args, [V2.tester]);
        return status;
      },
    } as unknown as PublicClient;
  }
  const good = [true, 1, time + 100n, 10n, 10n];
  it("uses the minimum agreed in the subscription and a single server-side block", async () => {
    assert.deepEqual(await readMembership(reader(good), V2.tester, () => end),
      { plan: "Basic", block: "42", expiresAt: end + 100000 });
  });
  it("denies inactive, unknown, underfunded and exactly expired subscriptions", async () => {
    for (const row of [[false, 1, time + 1n, 10n, 10n], [true, 4, time + 1n, 10n, 10n],
      [true, 1, time + 1n, 10n, 9n], [true, 1, time, 10n, 10n]]) {
      assert.equal(await readMembership(reader(row), V2.tester, () => end), null);
    }
  });
  it("rejects incorrect network, unexpected token and stale or future timestamps", async () => {
    for (const cfg of [{ chain: 56 }, { token: zeroAddress }, { age: 121n }, { age: -16n }]) {
      await assert.rejects(readMembership(reader(good, cfg), V2.tester, () => end));
    }
  });
});

async function fixture(t: TestContext) {
  const wallet = privateKeyToAccount(generatePrivateKey());
  const account = wallet.address;
  const state = {
    time: end, reads: 0, requests: 0,
    access: async (): Promise<Membership | null> => ({ plan: "Basic", block: "42", expiresAt: end + hour }),
    market: async (): Promise<Market> => ({ end, series: [summarize("BTCUSDT", candles(), end)], unavailable: [] }),
  };
  const server = createPanel({
    origin, account, staticDir: "dist-dapp", clock: () => state.time,
    membership: async address => { assert.equal(address, account); state.reads++; return state.access(); },
    market: async () => { state.requests++; return state.market(); },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); });
  const port = (server.address() as AddressInfo).port;
  const call = (path: string, data: object, cookie = "", headers: Record<string, string> = {}) =>
    new Promise<{ status: number; json: Record<string, unknown>; cookie: string; raw: string }>((resolve, reject) => {
      const req = request({ hostname: "127.0.0.1", port, path: "/api/" + path, method: "POST", agent: false,
        headers: { host: new URL(origin).host, origin, cookie, "content-type": "application/json", ...headers },
      }, res => {
        let body = "";
        res.on("data", chunk => { body += chunk; });
        res.on("end", () => {
          const raw = res.headers["set-cookie"]?.[0] ?? "";
          assert.equal(res.headers["cache-control"], "no-store");
          resolve({ status: res.statusCode!, json: JSON.parse(body), raw, cookie: raw.split(";")[0] });
        });
      });
      req.on("error", reject);
      req.end(JSON.stringify(data));
    });
  async function challenge() {
    const r = await call("challenge", { account });
    assert.equal(r.status, 200);
    const message = loginMessage(origin, account, String(r.json.nonce), Number(r.json.issued));
    const signature = await wallet.signMessage({ message });
    return { signature, cookie: r.cookie, message };
  }
  async function login() {
    const x = await challenge();
    const r = await call("login", { signature: x.signature }, x.cookie);
    assert.equal(r.status, 200);
    assert.notEqual(r.cookie, x.cookie);
    assert.match(r.raw, /HttpOnly; SameSite=Strict/);
    return r.cookie;
  }
  const radar = (cookie: string) => call("radar", { account }, cookie);
  return { call, challenge, login, radar, state, account, wallet };
}

describe("Joleri SIWE and protected HTTP resource", () => {
  it("binds each challenge to the wallet, network, host, URI and two-minute window", async t => {
    const f = await fixture(t);
    const a = parseSiweMessage((await f.challenge()).message);
    const b = parseSiweMessage((await f.challenge()).message);
    assert.equal(a.domain, "127.0.0.1:5173");
    assert.equal(a.uri, origin + "/");
    assert.equal(a.chainId, 97);
    assert.equal(a.address, f.account);
    assert.notEqual(a.nonce, b.nonce);
    assert.equal(a.expirationTime!.getTime() - a.issuedAt!.getTime(), CHALLENGE_MS);
  });
  it("requires same-origin JSON, the test account, and an authenticated session", async t => {
    const f = await fixture(t);
    const data = { account: f.account };
    assert.equal((await f.call("challenge", data, "", { origin: "https://example.org" })).status, 403);
    assert.equal((await f.call("challenge", data, "", { host: "localhost:5173" })).status, 403);
    assert.equal((await f.call("challenge", data, "", { "content-type": "text/plain" })).status, 415);
    assert.equal((await f.call("challenge", { account: zeroAddress })).status, 403);
    assert.equal((await f.radar("")).status, 401);
    assert.equal((await f.radar((await f.challenge()).cookie)).status, 401);
    assert.equal(f.state.reads, 0);
  });
  it("accepts a signed message once even with simultaneous submissions", async t => {
    const f = await fixture(t);
    const { signature, cookie } = await f.challenge();
    const submit = () => f.call("login", { signature }, cookie);
    const responses = await Promise.all([submit(), submit()]);
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 401]);
    assert.equal((await submit()).status, 401);
  });
  it("rejects a different signer, altered chain or expired challenge", async t => {
    const f = await fixture(t);
    const a = await f.challenge();
    const other = privateKeyToAccount(generatePrivateKey());
    const wrong = await other.signMessage({ message: a.message });
    assert.equal((await f.call("login", { signature: wrong }, a.cookie)).status, 401);
    assert.equal((await f.call("login", { signature: a.signature }, a.cookie)).status, 401);
    const b = await f.challenge();
    const altered = await f.wallet.signMessage({ message: b.message.replace("Chain ID: 97", "Chain ID: 56") });
    assert.equal((await f.call("login", { signature: altered }, b.cookie)).status, 401);
    const c = await f.challenge();
    f.state.time += CHALLENGE_MS;
    assert.equal((await f.call("login", { signature: c.signature }, c.cookie)).status, 401);
  });
  it("checks the chain again on every request and stops before loading data on denial", async t => {
    const f = await fixture(t);
    const cookie = await f.login();
    const first = await f.radar(cookie);
    assert.equal(first.status, 200);
    assert.ok(first.json.data);
    f.state.access = async () => null;
    const second = await f.radar(cookie);
    assert.equal(second.status, 403);
    assert.deepEqual(second.json, { code: "subscription" });
    assert.equal(f.state.reads, 2);
    assert.equal(f.state.requests, 1);
  });
  it("does not accept client-supplied permissions or another address", async t => {
    const f = await fixture(t);
    const cookie = await f.login();
    assert.equal((await f.call("radar", { account: f.account, active: true }, cookie)).status, 401);
    assert.equal((await f.call("radar", { account: zeroAddress }, cookie)).status, 401);
    assert.equal(f.state.requests, 0);
  });
  it("removes the session on logout and after 10 minutes", async t => {
    const f = await fixture(t);
    const cookie = await f.login();
    assert.equal((await f.call("logout", {}, cookie)).status, 200);
    assert.equal((await f.radar(cookie)).status, 401);
    const next = await f.login();
    f.state.time += 600000;
    assert.equal((await f.radar(next)).status, 401);
  });
  it("withholds data on RPC and market failures without returning internal errors", async t => {
    const f = await fixture(t);
    const cookie = await f.login();
    f.state.market = async () => { throw Error("internal"); };
    assert.deepEqual((await f.radar(cookie)).json, { code: "market" });
    f.state.access = async () => { throw Error("internal"); };
    const result = await f.radar(cookie);
    assert.equal(result.status, 503);
    assert.deepEqual(result.json, { code: "network" });
  });
  it("does not disclose the response if the user logs out during a market read", async t => {
    const f = await fixture(t);
    const cookie = await f.login();
    const source = f.state.market;
    f.state.market = async () => { await f.call("logout", {}, cookie); return source(); };
    assert.equal((await f.radar(cookie)).status, 401);
  });
  it("stops if the subscription expires during a market read", async t => {
    const f = await fixture(t);
    const cookie = await f.login();
    f.state.access = async () => ({ plan: "Basic", block: "42", expiresAt: end + 1 });
    const source = f.state.market;
    f.state.market = async () => { f.state.time++; return source(); };
    assert.equal((await f.radar(cookie)).status, 403);
  });
});
