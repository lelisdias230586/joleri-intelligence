import { createSiweMessage } from "viem/siwe";
import type { Address } from "viem";
import { V2 } from "./joleri.js";

export const CHALLENGE_MS = 120_000;

// Both sides construct the same EIP-4361 message. The server never accepts text from the browser.
export function loginMessage(origin: string, account: Address, nonce: string, issued: number) {
  const u = new URL(origin);
  return createSiweMessage({
    address: account, scheme: u.protocol.slice(0, -1), domain: u.host, uri: u.origin + "/",
    version: "1", chainId: V2.chainId, nonce,
    issuedAt: new Date(issued), expirationTime: new Date(issued + CHALLENGE_MS),
    statement: "Entrar no Radar Joleri de teste. Sem pagamento, transferencia ou permissao de gasto.",
  });
}
