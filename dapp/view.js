import { formatUnits } from "viem";
import { V2, PLANS, FIRST_HASH, quote, accessState } from "./joleri.ts";

export const el = id => document.getElementById(id);
export const short = a => a.slice(0, 8) + "…" + a.slice(-6);
export function units(value) {
  const [whole, fraction] = formatUnits(value, 18).split(".");
  return BigInt(whole).toLocaleString("pt-BR") + (fraction ? "," + fraction : "");
}
export const jolr = value => units(value) + " JOLR";
export const date = timestamp => timestamp ? new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric",
  hour: "2-digit", minute: "2-digit",
}).format(new Date(Number(timestamp) * 1000)) : "Sem assinatura";
const explorer = "https://testnet.bscscan.com/";
const labels = { none: "Sem plano", expired: "Vencido", active: "Ativo", suspended: "Suspenso" };

export function initView(onChange) {
  for (const p of PLANS) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "plan";
    input.className = "sr-only";
    input.value = String(p.id);
    input.checked = p.id === 1;
    input.addEventListener("change", onChange);
    const span = document.createElement("span");
    span.className = "plan";
    const small = document.createElement("small");
    small.id = "price" + p.id;
    small.textContent = "—";
    span.append(p.name, small);
    label.append(input, span);
    el("plans").append(label);
  }
  for (let i = 1; i <= 12; i++) {
    el("periods").add(new Option(i * 30 + " dias · " + i + (i === 1 ? " período" : " períodos"), i));
  }
  el("periods").addEventListener("change", onChange);
  for (const [label, key, type] of [
    ["Token", V2.token, "address"], ["Access", V2.access, "address"],
    ["Tesouraria", V2.treasury, "address"], ["Primeira compra Basic", FIRST_HASH, "tx"],
  ]) {
    const a = document.createElement("a");
    a.href = explorer + type + "/" + key;
    a.textContent = label + " · " + short(key) + " ↗";
    a.title = key;
    a.rel = "noreferrer";
    a.target = "_blank";
    el("links").append(a);
  }
}

export function selection() {
  return [Number(document.querySelector('input[name="plan"]:checked').value), Number(el("periods").value)];
}

export function notify(text = "", type = "info") {
  el("notice").textContent = text;
  el("notice").dataset.type = type;
  el("notice").hidden = !text;
}

export function draw(snapshot, { wallet = false, busy = false, offline = false } = {}) {
  const s = snapshot;
  const q = s && quote(s, ...selection());
  const write = wallet && q?.tester && !offline;
  el("actions").hidden = !write;
  el("connectButton").disabled = busy;
  el("connectButton").textContent = wallet ? "Sair da carteira" : "Conectar MetaMask";
  el("refreshButton").disabled = busy;
  el("approveButton").disabled = busy || !write || !q.canApprove;
  el("subscribeButton").disabled = busy || !write || !q.canSubscribe;
  el("revokeButton").hidden = !write || !s.allowance;
  el("revokeButton").disabled = busy || !write || !q.canRevoke;
  for (const input of document.querySelectorAll("select, input[name=plan]")) {
    input.disabled = busy || !s;
  }
  el("coverage").hidden = !s;
  el("reason").hidden = true;
  el("mode").textContent = offline ? "Simulação com dados salvos da rede de teste · Sem transações"
    : wallet ? "Carteira conectada · Operações restritas à Joleri Tester"
    : "Consulta pública da carteira de teste · Sem conexão com a MetaMask";
  if (!s) {
    for (const id of ["balance", "account", "gas", "allowance", "currentPlan", "expires",
      "held", "fee", "minimum", "total", "price1", "price2", "price3"]) el(id).textContent = "—";
    el("owner").textContent = "Carteira";
    el("account").removeAttribute("href");
    el("account").removeAttribute("title");
    el("badge").textContent = busy ? "Em consulta" : "Sem dados";
    el("badge").dataset.state = "";
    el("asOf").textContent = "";
    el("statusBox").textContent = busy ? "Consultando a rede de teste…" : "Atualize para consultar os dados.";
    return;
  }
  const state = accessState(s);
  el("owner").textContent = q.tester ? "Joleri Tester" : "Somente consulta";
  el("account").textContent = short(s.account) + " ↗";
  el("account").href = explorer + "address/" + s.account;
  el("account").title = s.account;
  el("balance").textContent = units(s.balance);
  const gas = units(s.nativeBalance);
  el("gas").title = gas + " tBNB";
  el("gas").textContent = gas.replace(/(,\d{9})\d+$/, "$1…") + " tBNB";
  el("allowance").textContent = jolr(s.allowance);
  el("badge").textContent = labels[state];
  el("badge").dataset.state = state;
  el("currentPlan").textContent = s.plans.find(p => p.id === s.planId)?.name ?? "Nenhum";
  el("expires").textContent = date(s.expiresAt);
  el("held").textContent = s.planId ? jolr(s.minimumBalance) : "—";
  if (state === "suspended") {
    el("reason").hidden = false;
    el("reason").textContent = "O período ainda está pago. Faltam " +
      jolr(s.minimumBalance - s.balance) + " para reativar o acesso sem nova mensalidade.";
  }
  el("asOf").textContent = "Bloco " + s.blockNumber.toLocaleString("pt-BR") + " · " + date(s.timestamp) + " BRT";
  for (const p of s.plans) el("price" + p.id).textContent = p.enabled ? jolr(p.monthlyFee) + " / 30 dias" : "Indisponível";
  el("feeLabel").textContent = "Pagamento por " + q.periods * 30 + " dias";
  el("fee").textContent = jolr(q.fee);
  el("minimum").textContent = jolr(q.plan.minimumBalance);
  el("total").textContent = jolr(q.required);
  const percent = q.deficit ? Number(s.balance * 1000n / q.required) / 10 : 100;
  el("percent").textContent = percent.toLocaleString("pt-BR") + "%";
  el("fill").style.width = percent + "%";
  el("gap").textContent = q.deficit ? (q.deficit === 10n ** 18n ? "Falta " : "Faltam ") + jolr(q.deficit) : "Saldo suficiente";
  el("detail").textContent = q.deficit
    ? "Saldo disponível de " + jolr(s.balance) + " para um total de " + jolr(q.required) + "."
    : "Após o pagamento, restarão " + jolr(s.balance - q.fee) + " na carteira.";
  const action = q.unexpired ? "Estender" : s.planId === q.plan.id ? "Renovar" : "Assinar";
  el("approveButton").textContent = q.canSubscribe ? "Valor aprovado" : "Aprovar " + jolr(q.fee);
  el("subscribeButton").textContent = action + " " + q.plan.name;
  let hint = q.blocked;
  if (q.deficit && hint.startsWith("Saldo insuficiente")) {
    hint = "Só o pagamento de " + jolr(q.fee) + " vai para a tesouraria. O saldo mínimo permanece na carteira.";
  }
  if (!hint) {
    if (offline) hint = "Esta simulação usa os valores do bloco salvo. Nenhum pagamento será realizado.";
    else if (!wallet) hint = "Conecte a conta Joleri Tester para operar na rede de teste.";
    else if (!q.tester) hint = "Esta conta permite apenas consultas. Para operar, selecione a Joleri Tester.";
    else if (q.canSubscribe) hint = "Aprovação exata disponível. Confira o plano e o período antes de confirmar.";
    else if (s.allowance) hint = "A aprovação atual é diferente do total. Zere a aprovação antes de autorizar o valor exato.";
    else hint = "Aprove somente o valor do pagamento. Depois, confirme a assinatura em outra operação.";
    if (q.unexpired) hint += " A extensão preserva o período já pago.";
  }
  el("statusBox").textContent = hint;
}
