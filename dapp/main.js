import {
  createPublicClient, createWalletClient, custom, getAddress, http, isAddressEqual, parseEventLogs,
} from "viem";
import { bscTestnet as chain } from "viem/chains";
import {
  V2, RPC, accessAbi, tokenAbi, confirmPurchase, quote, readSnapshot,
} from "./joleri.ts";
import { el, initView, draw, notify, selection, jolr, date } from "./view.js";
import { updateRadar, openRadar, closeRadar } from "./radar.js";

const publicReader = createPublicClient({ chain, transport: http(RPC, { retryCount: 1, timeout: 15000 }) });
let session;
let snapshot;
let busy = false;
let epoch = 0;
let pendingHash;

function render() {
  draw(snapshot, { wallet: Boolean(session), busy });
  updateRadar(session, snapshot, busy || !!pendingHash);
  if (pendingHash) {
    el("actions").hidden = true;
    el("statusBox").textContent = "Transação pendente. Use Atualizar para conferir o recibo antes de operar.";
  }
}
const isCurrent = id => id === epoch;
function guard(id) {
  if (!isCurrent(id)) throw new Error("A conexão mudou.");
}

function invalidate(message) {
  epoch++;
  if (session) {
    for (const name of ["accountsChanged", "chainChanged", "disconnect"]) {
      session.provider.removeListener?.(name, walletChanged);
    }
  }
  closeRadar();
  session = undefined;
  snapshot = undefined;
  busy = false;
  if (el("review").open) el("review").close("cancel");
  notify(message, "warning");
  render();
}
function walletChanged() {
  invalidate("A conta ou a rede mudou. Confira a MetaMask e conecte novamente.");
}

async function perform(task) {
  if (busy) return;
  const id = ++epoch;
  busy = true;
  render();
  try {
    await task(id);
  } catch (err) {
    if (!isCurrent(id)) return;
    snapshot = undefined;
    const rejected = err?.code === 4001 || err?.cause?.code === 4001 || err?.name === "UserRejectedRequestError";
    const message = rejected ? "Operação cancelada na MetaMask."
      : err?.shortMessage ? "Não foi possível concluir a operação na rede de teste. Confira a conexão e atualize."
      : err?.message || "Falha na consulta.";
    notify(pendingHash ? "Transação enviada. Confira o recibo antes de tentar novamente. " + message : message,
      rejected ? "warning" : "error");
  } finally {
    if (isCurrent(id)) {
      busy = false;
      render();
    }
  }
}

async function ensureWallet(id) {
  guard(id);
  const { provider, account } = session;
  const [chainId, accounts] = await Promise.all([
    provider.request({ method: "eth_chainId" }),
    provider.request({ method: "eth_accounts" }),
  ]);
  guard(id);
  if (Number(chainId) !== V2.chainId || !accounts[0] || !isAddressEqual(accounts[0], account)) {
    walletChanged();
    guard(id);
  }
}

async function refresh(id, minBlock = 0n) {
  guard(id);
  snapshot = undefined;
  render();
  notify();
  if (session) await ensureWallet(id);
  guard(id);
  const data = await readSnapshot(session?.reader ?? publicReader, session?.account ?? V2.tester);
  guard(id);
  if (session) await ensureWallet(id);
  guard(id);
  if (data.blockNumber < minBlock) throw new Error("O provedor ainda não alcançou o bloco confirmado. Atualize.");
  snapshot = data;
}

async function connect(id) {
  if (session) {
    invalidate("Carteira desconectada do painel.");
    await perform(reload);
    return;
  }
  const provider = window.ethereum;
  if (typeof provider?.request !== "function") {
    notify("Para operar, abra o painel no navegador com MetaMask. A consulta pública continua disponível.", "warning");
    return;
  }
  notify("Confirme a conexão na MetaMask.");
  const accounts = await provider.request({ method: "eth_requestAccounts" });
  guard(id);
  if (!accounts[0]) throw new Error("Nenhuma conta foi autorizada.");
  if (Number(await provider.request({ method: "eth_chainId" })) !== V2.chainId) {
    guard(id);
    try {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x61" }] });
    } catch (err) {
      if (err?.code !== 4902) throw err;
      guard(id);
      await provider.request({ method: "wallet_addEthereumChain", params: [{
        chainId: "0x61", chainName: "BNB Smart Chain Testnet",
        nativeCurrency: { name: "Test BNB", symbol: "tBNB", decimals: 18 },
        rpcUrls: [RPC], blockExplorerUrls: ["https://testnet.bscscan.com"],
      }] });
    }
  }
  guard(id);
  const transport = custom(provider, { retryCount: 0 });
  session = {
    provider, account: getAddress(accounts[0]),
    reader: createPublicClient({ chain, transport }),
    wallet: createWalletClient({ chain, transport }),
  };
  for (const name of ["accountsChanged", "chainChanged", "disconnect"]) provider.on?.(name, walletChanged);
  await refresh(id);
}

function review(action, q) {
  const dialog = el("review");
  dialog.returnValue = "cancel";
  el("reviewTitle").textContent = el(action + "Button").textContent;
  el("summary").textContent = action === "revoke"
    ? "Remover a permissão de gasto do Access. A assinatura existente continua válida."
    : action === "approve"
      ? "Permitir que o Access utilize exatamente " + jolr(q.fee) + ". A assinatura exige uma segunda confirmação."
      : q.plan.name + " por " + q.periods * 30 + " dias. Pagamento de " + jolr(q.fee) +
        ". Validade estimada até " + date(q.estimatedExpiry) + " (Brasília).";
  el("destination").textContent = (action === "subscribe" ? "Tesouraria " + V2.treasury : "Access " + V2.access);
  return new Promise(resolve => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "continue"), { once: true });
    dialog.showModal();
  });
}

const permissions = { approve: "canApprove", revoke: "canRevoke", subscribe: "canSubscribe" };

async function transact(id, action) {
  if (!session || !snapshot || pendingHash) return;
  const { account, reader, wallet } = session;
  const [planId, periods] = selection();
  const before = quote(snapshot, planId, periods);
  if (!before[permissions[action]] || !await review(action, before)) return;
  guard(id);
  const prev = snapshot;
  await refresh(id);
  guard(id);
  const s = snapshot;
  const q = quote(s, planId, periods);
  if (!q[permissions[action]] || q.fee !== before.fee || q.required !== before.required ||
      before.unexpired !== q.unexpired || prev.expiresAt !== s.expiresAt || prev.allowance !== s.allowance || prev.balance !== s.balance) {
    notify("Os dados mudaram. Revise o resumo atualizado antes de confirmar.", "warning");
    return;
  }
  const buying = action === "subscribe";
  const value = action === "revoke" ? 0n : q.fee;
  notify("Simulando a operação na rede de teste…");
  const { request } = await reader.simulateContract(buying
    ? { account, address: V2.access, abi: accessAbi, functionName: "subscribe", args: [planId, periods] }
    : { account, address: V2.token, abi: tokenAbi, functionName: "approve", args: [V2.access, value] });
  await ensureWallet(id);
  guard(id);
  notify("Confira a operação na MetaMask.");
  const hash = await wallet.writeContract(request);
  if (!/^0x[0-9a-f]{64}$/i.test(hash)) throw new Error("Identificador de transação inválido.");
  el("transactionLink").href = "https://testnet.bscscan.com/tx/" + hash;
  el("transactionLink").hidden = false;
  pendingHash = hash;
  if (!isCurrent(id)) {
    render();
    notify("Carteira alterada durante o envio. Confira o recibo antes de operar.", "warning");
    return;
  }
  notify("Aguardando o recibo na BSC Testnet…");
  render();
  const receipt = await reader.waitForTransactionReceipt({ hash, confirmations: 1, timeout: 120000 });
  guard(id);
  if (receipt.transactionHash !== hash || receipt.status !== "success") {
    pendingHash = undefined;
    throw new Error("Transação substituída ou revertida. Confira o recibo e atualize.");
  }
  let expectedExpiry;
  if (buying) {
    const block = await reader.getBlock({ blockHash: receipt.blockHash });
    expectedExpiry = confirmPurchase(receipt, block.timestamp, {
      hash, planId, periods, fee: q.fee, priorExpiry: s.expiresAt,
    });
  } else {
    const approved = parseEventLogs({ abi: tokenAbi, logs: receipt.logs, eventName: "Approval" });
    if (!approved.some(e => !e.removed && isAddressEqual(e.address, V2.token) &&
        isAddressEqual(e.args.owner, account) && isAddressEqual(e.args.spender, V2.access) &&
        e.args.value === value)) throw new Error("Não foi possível conferir a aprovação.");
  }
  guard(id);
  pendingHash = undefined;
  await refresh(id, receipt.blockNumber);
  guard(id);
  if (buying ? !snapshot.active || snapshot.planId !== planId ||
      snapshot.expiresAt !== expectedExpiry || snapshot.allowance !== 0n : snapshot.allowance !== value) {
    throw new Error("O recibo foi confirmado, mas o estado da carteira mudou. Verifique antes de repetir.");
  }
  notify(buying ? "Assinatura " + q.plan.name + " confirmada." :
    action === "revoke" ? "Aprovação zerada." : "Aprovação confirmada. Agora revise a assinatura.", "success");
}

async function reload(id) {
  if (pendingHash) {
    const receipt = await publicReader.getTransactionReceipt({ hash: pendingHash });
    guard(id);
    if (receipt.transactionHash !== pendingHash) throw new Error("Confira a transação pendente.");
    const succeeded = receipt.status === "success";
    pendingHash = undefined;
    await refresh(id, receipt.blockNumber);
    guard(id);
    notify(succeeded ? "Transação registrada. Confira o recibo e os dados atualizados."
      : "A transação foi revertida.", "warning");
  } else await refresh(id);
}
initView(render);
el("openRadar").onclick = () => perform(async id => {
  if (!session || !snapshot?.active || !isAddressEqual(session.account, V2.tester)) return;
  const check = async () => { await ensureWallet(id); guard(id); };
  await openRadar(session, check, () => isCurrent(id));
});
el("logoutRadar").onclick = () => perform(async () => { await closeRadar(); });
el("connectButton").onclick = () => perform(connect);
el("refreshButton").onclick = () => perform(reload);
for (const action of Object.keys(permissions)) {
  el(action + "Button").onclick = () => perform(id => transact(id, action));
}
perform(refresh);
