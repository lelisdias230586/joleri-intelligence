import {
  encodeFunctionData, getAddress, isAddressEqual, parseAbi, parseEventLogs,
  type Address, type Hash, type PublicClient, type Transaction, type TransactionReceipt,
} from "viem";

export const RPC = "https://bsc-testnet-dataseed.bnbchain.org";
export const V2 = {
  token: getAddress("0xFE67d22F3540B4368340e2043B404bB7205eC441"),
  access: getAddress("0x8148Eb91811296DaE1c01008cdf54bEA18e45DDe"),
  treasury: getAddress("0x8EbB2BD841f85474F8Dc430B810F0C8a0D950D71"),
  tester: getAddress("0x1D34F5b9FAfcCb22bc0Bca4D3dC0d42b309a0eE4"),
  chainId: 97,
} as const;
export const FIRST_HASH = "0xe8dbf60d3997f817ad344893959d69b8313362261b031d807db1c0a5a0fcd021";
export const UNIT = 10n ** 18n;
export const PERIOD = 30n * 86400n;
export const PLANS = [
  { id: 1, name: "Basic", minimumBalance: 10000n * UNIT, monthlyFee: 500n * UNIT },
  { id: 2, name: "Pro", minimumBalance: 50000n * UNIT, monthlyFee: 2000n * UNIT },
  { id: 3, name: "Elite", minimumBalance: 200000n * UNIT, monthlyFee: 7500n * UNIT },
] as const;

export const tokenAbi = parseAbi([
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function paused() view returns (bool)",
  "function balanceOf(address account) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 value) returns (bool)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
  "event Approval(address indexed owner, address indexed spender, uint256 value)",
]);
export const accessAbi = parseAbi([
  "function jolr() view returns (address)",
  "function treasury() view returns (address)",
  "function paused() view returns (bool)",
  "function BILLING_PERIOD() view returns (uint64)",
  "function MAX_MONTHS_PER_PURCHASE() view returns (uint16)",
  "function getPlan(uint8 planId) view returns ((uint128 minimumBalance, uint128 monthlyFee, bool enabled))",
  "function accessStatus(address subscriber) view returns (bool active, uint8 planId, uint64 expiresAt, uint256 minimumBalance, uint256 currentBalance)",
  "function subscribe(uint8 planId, uint16 monthsCount)",
  "event SubscriptionPurchased(address indexed subscriber, uint8 indexed planId, uint16 monthsCount, uint256 feePaid, uint64 expiresAt)",
]);

export type Plan = {
  id: number; name: string; minimumBalance: bigint; monthlyFee: bigint; enabled: boolean;
};
export type Snapshot = {
  account: Address; blockNumber: bigint; timestamp: bigint; balance: bigint;
  nativeBalance: bigint; allowance: bigint; tokenPaused: boolean; accessPaused: boolean;
  active: boolean; planId: number; expiresAt: bigint; minimumBalance: bigint; plans: Plan[];
};

function check(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Error(reason);
}

export async function checkNetwork(client: PublicClient) {
  check(await client.getChainId() === V2.chainId, "Selecione a BNB Smart Chain Testnet (97).");
}

// Fix every read to the same block. An interrupted read never produces a partial quote.
export async function readSnapshot(client: PublicClient, account: Address): Promise<Snapshot> {
  await checkNetwork(client);
  const { number: blockNumber, timestamp } = await client.getBlock({ blockTag: "latest" });
  const token = { address: V2.token, abi: tokenAbi, blockNumber } as const;
  const access = { address: V2.access, abi: accessAbi, blockNumber } as const;
  const [symbol, decimals, linkedToken, treasury, period, limit, tokenPaused,
    accessPaused, nativeBalance, allowance, status, plans] = await Promise.all([
    client.readContract({ ...token, functionName: "symbol" }),
    client.readContract({ ...token, functionName: "decimals" }),
    client.readContract({ ...access, functionName: "jolr" }),
    client.readContract({ ...access, functionName: "treasury" }),
    client.readContract({ ...access, functionName: "BILLING_PERIOD" }),
    client.readContract({ ...access, functionName: "MAX_MONTHS_PER_PURCHASE" }),
    client.readContract({ ...token, functionName: "paused" }),
    client.readContract({ ...access, functionName: "paused" }),
    client.getBalance({ address: account, blockNumber }),
    client.readContract({ ...token, functionName: "allowance", args: [account, V2.access] }),
    client.readContract({ ...access, functionName: "accessStatus", args: [account] }),
    Promise.all(PLANS.map(async ({ id, name }) => ({
      id, name, ...await client.readContract({ ...access, functionName: "getPlan", args: [id] }),
    }))),
  ]);
  check(symbol === "JOLR" && decimals === 18 && isAddressEqual(linkedToken, V2.token),
    "O token da rede difere do JOLR V2.");
  check(isAddressEqual(treasury, V2.treasury), "A tesouraria mudou. Revise o destino antes de continuar.");
  check(period === PERIOD && limit === 12, "Os prazos do contrato mudaram. Revise a configuração.");
  const [active, planId, expiresAt, minimumBalance, balance] = status;
  check(planId <= PLANS.length && active === (planId > 0 && expiresAt > timestamp && balance >= minimumBalance),
    "A resposta de acesso é inconsistente. Atualize a consulta.");
  await checkNetwork(client);
  return { account, blockNumber, timestamp, balance, nativeBalance, allowance,
    tokenPaused, accessPaused, active, planId, expiresAt, minimumBalance, plans };
}

export function accessState(s: Snapshot) {
  if (!s.planId) return "none";
  if (s.expiresAt <= s.timestamp) return "expired";
  return s.active ? "active" : "suspended";
}

export function quote(s: Snapshot, planId: number, periods: number) {
  const plan = s.plans.find(p => p.id === planId);
  const expected = PLANS.find(p => p.id === planId);
  check(plan && expected, "Selecione um plano válido.");
  check(Number.isInteger(periods) && periods >= 1 && periods <= 12,
    "Use de 1 a 12 períodos de 30 dias.");
  const fee = plan.monthlyFee * BigInt(periods);
  const required = plan.minimumBalance + fee;
  const deficit = required > s.balance ? required - s.balance : 0n;
  const unexpired = s.expiresAt > s.timestamp && s.planId !== 0;
  const base = unexpired ? s.expiresAt : s.timestamp;
  const estimatedExpiry = base + BigInt(periods) * PERIOD;
  const known = plan.monthlyFee === expected.monthlyFee &&
    plan.minimumBalance === expected.minimumBalance;
  let blocked = "";
  if (!known) blocked = "As condições mudaram. Revise os valores do contrato antes de continuar.";
  else if (s.tokenPaused || s.accessPaused) blocked = "Novas assinaturas estão pausadas na rede.";
  else if (!plan.enabled) blocked = "O plano está indisponível para novas compras.";
  else if (unexpired && s.planId !== planId) blocked = "A troca de plano só fica disponível após o vencimento.";
  else if (unexpired && !s.active) blocked = "Recomponha o saldo mínimo para recuperar o acesso já pago.";
  else if (unexpired && s.minimumBalance !== plan.minimumBalance)
    blocked = "O mínimo contratado mudou. Aguarde o fim do período pago para contratar novamente.";
  else if (deficit) blocked = "Saldo insuficiente para pagar e manter o mínimo.";
  else if (!s.nativeBalance) blocked = "Sem tBNB para as taxas da rede de teste.";
  const tester = isAddressEqual(s.account, V2.tester);
  const canRevoke = tester && s.nativeBalance > 0n && s.allowance > 0n;
  const canApprove = tester && !blocked && s.allowance === 0n;
  const canSubscribe = tester && !blocked && s.allowance === fee;
  return { plan, periods, fee, required, deficit, unexpired, estimatedExpiry, blocked,
    tester, canApprove, canSubscribe, canRevoke };
}

type Addresses = Pick<typeof V2, "token" | "access" | "treasury" | "tester">;
type Purchase = { hash: Hash; planId: number; periods: number; fee: bigint; priorExpiry: bigint };

// The proof of a past purchase does not depend on today's balance, approval or plan.
export function confirmPurchase(
  receipt: TransactionReceipt, timestamp: bigint, order: Purchase, addresses: Addresses = V2,
) {
  const { token, access, tester, treasury } = addresses;
  check(receipt.status === "success" && receipt.transactionHash === order.hash &&
    receipt.to && isAddressEqual(receipt.to, access) && isAddressEqual(receipt.from, tester),
    "O recibo não corresponde à compra solicitada.");
  const logs = receipt.logs.filter(log => !log.removed && log.transactionHash === order.hash &&
    log.blockHash === receipt.blockHash);
  const payments = parseEventLogs({ abi: tokenAbi, logs, eventName: "Transfer" })
    .filter(e => isAddressEqual(e.address, token) && isAddressEqual(e.args.from, tester));
  check(payments.length === 1 && isAddressEqual(payments[0].args.to, treasury) &&
    payments[0].args.value === order.fee, "O pagamento à tesouraria não confere.");
  const events = parseEventLogs({ abi: accessAbi, logs, eventName: "SubscriptionPurchased" })
    .filter(e => isAddressEqual(e.address, access));
  const expiry = (order.priorExpiry > timestamp ? order.priorExpiry : timestamp) +
    BigInt(order.periods) * PERIOD;
  check(events.length === 1 && isAddressEqual(events[0].args.subscriber, tester) &&
    events[0].args.planId === order.planId && events[0].args.monthsCount === order.periods &&
    events[0].args.feePaid === order.fee && events[0].args.expiresAt === expiry,
    "O evento de assinatura ou a validade não confere.");
  return expiry;
}

export function checkFirstCall(tx: Transaction, receipt: TransactionReceipt) {
  check(tx.hash === FIRST_HASH && tx.blockNumber === 122632073n &&
    tx.blockNumber === receipt.blockNumber && tx.blockHash === receipt.blockHash &&
    tx.to && isAddressEqual(tx.to, V2.access) && isAddressEqual(tx.from, V2.tester) &&
    tx.value === 0n && tx.input === encodeFunctionData({
      abi: accessAbi, functionName: "subscribe", args: [1, 1],
    }), "Transação diferente da primeira assinatura Basic V2.");
}

export async function readFirstPurchase(client: PublicClient) {
  await checkNetwork(client);
  const [tx, receipt] = await Promise.all([
    client.getTransaction({ hash: FIRST_HASH }),
    client.getTransactionReceipt({ hash: FIRST_HASH }),
  ]);
  checkFirstCall(tx, receipt);
  const block = await client.getBlock({ blockNumber: receipt.blockNumber });
  check(block.hash === receipt.blockHash && block.transactions.includes(FIRST_HASH),
    "O bloco consultado não confirma a transação.");
  const fee = PLANS[0].monthlyFee;
  const expiry = confirmPurchase(receipt, block.timestamp, {
    hash: FIRST_HASH, planId: 1, periods: 1, priorExpiry: 0n, fee,
  });
  return { hash: FIRST_HASH, blockNumber: block.number, timestamp: block.timestamp, fee, expiry };
}

// Optional end-of-block audit. Public nodes may retain receipts after pruning old state.
export async function readFirstBalances(client: PublicClient, purchase: { blockNumber: bigint; expiry: bigint }) {
  await checkNetwork(client);
  const blockNumber = purchase.blockNumber;
  const token = { address: V2.token, abi: tokenAbi, blockNumber } as const;
  const balanceOf = (owner: Address) => client.readContract({ ...token, functionName: "balanceOf", args: [owner] });
  const [native, balance, allowance, treasury, retained, status] = await Promise.all([
    client.getBalance({ address: V2.tester, blockNumber }),
    balanceOf(V2.tester),
    client.readContract({ ...token, functionName: "allowance", args: [V2.tester, V2.access] }),
    balanceOf(V2.treasury),
    balanceOf(V2.access),
    client.readContract({
      address: V2.access, abi: accessAbi, functionName: "accessStatus", args: [V2.tester], blockNumber,
    }),
  ]);
  const [active, plan, expiry, minimum, current] = status;
  return {
    gasAvailable: native > 0n,
    testerRetainedMinimum: balance === PLANS[0].minimumBalance && current === balance,
    allowanceSpent: allowance === 0n,
    treasuryAfterPayment: treasury === 20000500n * UNIT,
    accessRetainedNothing: retained === 0n,
    validSubscription: active && plan === 1 && expiry === purchase.expiry && minimum === PLANS[0].minimumBalance,
  };
}
