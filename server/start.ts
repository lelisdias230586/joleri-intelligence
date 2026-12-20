import { resolve } from "node:path";
import { createPublicClient, http } from "viem";
import { bscTestnet } from "viem/chains";
import { RPC, V2 } from "../dapp/joleri.js";
import { readMembership } from "./access.js";
import { createPanel } from "./app.js";
import { createMarket } from "./market.js";

const origin = "http://127.0.0.1:5173";
const client = createPublicClient({
  chain: bscTestnet, cacheTime: 0, transport: http(RPC, { retryCount: 1, timeout: 15000 }),
});
const server = createPanel({
  origin, account: V2.tester, staticDir: resolve("dist-dapp"),
  membership: account => readMembership(client, account),
  market: createMarket(),
});
server.listen(5173, "127.0.0.1", () => console.log("Joleri Intelligence 2.2 · " + origin));
