import { isAddressEqual, type Address, type PublicClient } from "viem";
import { accessAbi, checkNetwork, PLANS, V2 } from "../dapp/joleri.js";

export type Membership = {
  plan: string;
  block: string;
  expiresAt: number;
};

// The data source is the server's own RPC. Browser claims and past payments never authorize access.
export async function readMembership(
  client: PublicClient, account: Address, now: () => number = Date.now,
): Promise<Membership | null> {
  await checkNetwork(client);
  const { timestamp, number: blockNumber } = await client.getBlock({ blockTag: "latest" });
  const access = { address: V2.access, abi: accessAbi, blockNumber } as const;
  const [token, status] = await Promise.all([
    client.readContract({ ...access, functionName: "jolr" }),
    client.readContract({ ...access, functionName: "accessStatus", args: [account] }),
  ]);
  const age = now() - Number(timestamp) * 1000;
  if (!isAddressEqual(token, V2.token) || !Number.isFinite(age) || age > 120_000 || age < -15_000) {
    throw new Error("Não foi possível validar a rede de teste.");
  }
  const [active, id, expires, minimum, balance] = status;
  const plan = PLANS.find(p => p.id === id);
  const expiresAt = Number(expires) * 1000;
  if (!active || !plan || expires <= timestamp || !Number.isSafeInteger(expiresAt) ||
      expiresAt <= now() || balance < minimum) return null;
  return { plan: plan.name, block: blockNumber.toString(), expiresAt };
}
