import { createPublicClient, formatEther, http } from "viem";
import { bscTestnet } from "viem/chains";
import {
  RPC, V2, accessState, quote, readFirstBalances, readFirstPurchase, readSnapshot,
} from "../dapp/joleri.js";

// Public reads only. Never load the deployer, its keystore or a wallet client.
const client = createPublicClient({
  chain: bscTestnet,
  transport: http(process.env.BSC_TESTNET_RPC_URL || RPC, { retryCount: 1, timeout: 15000 }),
});
const date = (seconds: bigint) => seconds ? new Date(Number(seconds) * 1000).toISOString() : null;
const amount = (wei: bigint) => formatEther(wei);
const [first, live] = await Promise.allSettled([
  readFirstPurchase(client),
  readSnapshot(client, V2.tester),
]);

const result: Record<string, unknown> = { chainIdExpected: V2.chainId, account: V2.tester };
if (first.status === "fulfilled") {
  const p = first.value;
  result.payment = { verified: true, hash: p.hash, block: String(p.blockNumber),
    paidJolr: amount(p.fee), paidAt: date(p.timestamp), validUntil: date(p.expiry) };
  if (process.env.JOLERI_ARCHIVE === "1") {
    try {
      const checks = await readFirstBalances(client, p);
      result.endOfPaymentBlock = checks;
      if (!Object.values(checks).every(Boolean)) process.exitCode = 1;
    } catch {
      result.endOfPaymentBlock = { error: "Não foi possível ler os saldos históricos. Use um RPC com arquivo." };
      process.exitCode = 1;
    }
  }
} else {
  result.payment = { verified: false, error: "Não foi possível confirmar a primeira compra no RPC." };
  process.exitCode = 1;
}

if (live.status === "fulfilled") {
  const s = live.value;
  result.current = {
    block: String(s.blockNumber), asOf: date(s.timestamp), state: accessState(s),
    active: s.active, planId: s.planId, validUntil: date(s.expiresAt),
    balanceJolr: amount(s.balance), minimumJolr: amount(s.minimumBalance),
    allowanceJolr: amount(s.allowance), gasTbnb: amount(s.nativeBalance),
    tokenPaused: s.tokenPaused, accessPaused: s.accessPaused,
    plans: s.plans.map(p => {
      const q = quote(s, p.id, 1);
      return { name: p.name, enabled: p.enabled, feeJolr: amount(q.fee),
        minimumJolr: amount(p.minimumBalance), requiredJolr: amount(q.required),
        shortfallJolr: amount(q.deficit), blocked: q.blocked || null };
    }),
  };
} else {
  result.current = { error: "Não foi possível validar o estado atual da BSC Testnet e dos contratos V2." };
  process.exitCode = 1;
}
console.log(JSON.stringify(result, null, 2));
