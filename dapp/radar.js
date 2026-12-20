import { showSeries } from "./marketView.js";
import { isAddressEqual } from "viem";
import { V2 } from "./joleri.ts";
import { loginMessage } from "./signin.ts";
import { el, date } from "./view.js";

const reasons = {
  account: "Selecione a Joleri Tester.",
  session: "A sessão terminou. Entre novamente com a carteira.",
  signature: "A assinatura da mensagem não foi confirmada. Tente novamente.",
  subscription: "A rede não confirmou uma assinatura ativa com o saldo exigido. Atualize o painel.",
  network: "A consulta do contrato falhou. Tente novamente.",
  market: "Ainda não há séries completas disponíveis. Tente novamente mais tarde.",
  limit: "Muitas solicitações de entrada. Aguarde dois minutos.",
};
let signedIn = false;
let signing = false;
let timer;
let note = "";

async function post(endpoint, fields = {}) {
  const response = await fetch("/api/" + endpoint, {
    method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(fields),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(), { reason: data.code });
  return data;
}

function clearView() {
  clearTimeout(timer);
  el("radarCards").replaceChildren();
  el("radarCards").hidden = true;
  el("radarSource").hidden = true;
  el("radarSource").textContent = "";
}

export function updateRadar(session, snapshot, busy) {
  const locked = !session || !isAddressEqual(session.account, V2.tester) || !snapshot?.active;
  if (locked) {
    clearView();
    note = "";
  }
  el("openRadar").disabled = locked || busy;
  el("openRadar").textContent = signedIn ? "Atualizar radar" : "Entrar com a carteira";
  el("logoutRadar").hidden = !signedIn;
  el("logoutRadar").disabled = busy;
  el("radarStatus").textContent = note || (!session
    ? "Compare BTC, ETH e BNB nas últimas 24 horas completas. Conecte a Joleri Tester com assinatura ativa."
    : locked ? "O radar exige a carteira Joleri Tester com assinatura ativa e saldo mínimo."
    : "A entrada pede a assinatura de uma mensagem na carteira. Não há cobrança nem aprovação de tokens.");
}

export async function closeRadar() {
  const logout = signedIn || signing;
  signedIn = false;
  signing = false;
  note = "";
  clearView();
  if (logout) {
    try { await post("logout"); }
    catch { note = "Painel fechado. A conexão falhou ao encerrar a sessão no servidor."; }
  }
}

export async function openRadar(session, ensureWallet, isCurrent) {
  const { account, wallet } = session;
  clearView();
  try {
    await ensureWallet();
    if (!signedIn) {
      signing = true;
      el("radarStatus").textContent = "Confira a mensagem de entrada na MetaMask.";
      const { nonce, issued } = await post("challenge", { account });
      await ensureWallet();
      const message = loginMessage(location.origin, account, nonce, issued);
      const signature = await wallet.signMessage({ account, message });
      await ensureWallet();
      await post("login", { signature });
      if (!isCurrent()) return;
      signing = false;
      signedIn = true;
    }
    el("radarStatus").textContent = "Conferindo acesso no contrato e consultando o mercado…";
    const { access, data, until } = await post("radar", { account });
    await ensureWallet();
    const ms = Math.min(until, access.expiresAt, Date.now() + 60000) - Date.now();
    if (ms <= 0) throw Object.assign(new Error(), { reason: "session" });
    note = access.plan + " · Acesso conferido no bloco " + BigInt(access.block).toLocaleString("pt-BR") +
      ". Últimas 24 horas completas até " + date(data.end / 1000) + " (Brasília).";
    if (data.unavailable.length) note += " Séries indisponíveis em " + data.unavailable.join(", ") + ".";
    showSeries(el("radarCards"), data);
    el("radarCards").hidden = false;
    el("radarSource").textContent = "Binance Spot · Preços em USDT. Cada gráfico usa sua própria escala. Dados históricos para teste.";
    el("radarSource").hidden = false;
    timer = setTimeout(() => {
      clearView();
      note = "Atualize o radar para conferir novamente o acesso e os dados.";
      el("radarStatus").textContent = note;
    }, ms);
  } catch (e) {
    if (!isCurrent()) return;
    clearView();
    if (e.reason === "session" || e.reason === "signature") signedIn = false;
    const cancel = e.code === 4001 || e.name === "UserRejectedRequestError";
    note = cancel ? "Entrada cancelada na carteira." : reasons[e.reason] ||
      "O radar não está disponível. Confira se iniciou o servidor com npm run dapp.";
  } finally {
    if (isCurrent()) signing = false;
  }
}
