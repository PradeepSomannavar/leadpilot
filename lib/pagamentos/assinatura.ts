/** A PROVA DE ORIGEM DO AVISO DE PAGAMENTO — o segredo de CADA recebimento (issue #3509). */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import { urlPublicaUsavel } from "@/lib/escalacao/url-publica";

export const CABECALHO_DO_TOKEN = "x-webhook-token";
/** O parâmetro de query que leva o segredo. Lido por NOME: a ordem muda no aviso. */
export const PARAMETRO_DO_TOKEN_NA_URL = "t";

export const PARAMETRO_DO_RECEBIMENTO_NA_URL = "r";

export type VereditoDaOrigem =
  | { ok: true; modo: "token" | "url_token" }
  | { ok: false; motivo: "sem_token" | "token_invalido" };

/** sha256 hex do segredo — a forma que o banco guarda (CHECK da 9312). */
export function hashDoToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Um segredo novo para um recebimento: 32 bytes aleatórios, e o hash que vai para o banco. */
export function novoTokenDoAviso(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashDoToken(token) };
}

export function verificarOrigem(
  headers: Headers,
  tokenInUrl: string | null,
  hashSaved: string,
): VereditoDaOrigem {
  const header = headers.get(CABECALHO_DO_TOKEN);
  if (header !== null) return compare(header, hashSaved, "token");
  if (tokenInUrl !== null) return compare(tokenInUrl, hashSaved, "url_token");
  return { ok: false, motivo: "sem_token" };
}

function compare(received: string, hashSaved: string, mode: "token" | "url_token"): VereditoDaOrigem {

  // hash guardado fora da forma é recusa, nunca exceção.
  if (!/^[0-9a-f]{64}$/.test(hashSaved)) return { ok: false, motivo: "token_invalido" };
  const a = Buffer.from(hashDoToken(received), "hex");
  const b = Buffer.from(hashSaved, "hex");
  return timingSafeEqual(a, b) ? { ok: true, modo: mode } : { ok: false, motivo: "token_invalido" };
}


export function urlDoAviso(base: string, provider: string, receiptId: string, token: string): string | null {
  const clean = base.trim().replace(/\/+$/, "");
  if (!URL.canParse(clean) || new URL(clean).protocol !== "https:" || !urlPublicaUsavel(clean)) return null;
  const url = new URL(`${clean}/api/v1/webhooks/pagamento/${provider}`);
  url.searchParams.set(PARAMETRO_DO_RECEBIMENTO_NA_URL, receiptId);
  url.searchParams.set(PARAMETRO_DO_TOKEN_NA_URL, token);
  return url.toString();
}
