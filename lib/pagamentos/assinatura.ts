/** A PROVA DE ORIGEM DO AVISO DE PAGAMENTO — o segredo de CADA recebimento (issue #3509). */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import { urlPublicaUsavel } from "@/lib/escalacao/url-publica";

export const CABECALHO_DO_TOKEN = "x-webhook-token";
/** O parâmetro de query que leva o segredo. Lido por NOME: a ordem muda no aviso. */
export const PARAMETRO_DO_TOKEN_NA_URL = "t";
/** O parâmetro de query que leva o id do recebimento. */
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
  tokenNaUrl: string | null,
  hashGuardado: string,
): VereditoDaOrigem {
  const cabecalho = headers.get(CABECALHO_DO_TOKEN);
  if (cabecalho !== null) return comparar(cabecalho, hashGuardado, "token");
  if (tokenNaUrl !== null) return comparar(tokenNaUrl, hashGuardado, "url_token");
  return { ok: false, motivo: "sem_token" };
}

function comparar(recebido: string, hashGuardado: string, modo: "token" | "url_token"): VereditoDaOrigem {
  // Os dois lados viram 32 bytes: `timingSafeEqual` exige o mesmo tamanho, e
  // hash guardado fora da forma é recusa, nunca exceção.
  if (!/^[0-9a-f]{64}$/.test(hashGuardado)) return { ok: false, motivo: "token_invalido" };
  const a = Buffer.from(hashDoToken(recebido), "hex");
  const b = Buffer.from(hashGuardado, "hex");
  return timingSafeEqual(a, b) ? { ok: true, modo } : { ok: false, motivo: "token_invalido" };
}

/**
 * O endereço que a atendente cola como "URL do Webhook" ao criar o link no
 * provedor.
 */
export function urlDoAviso(base: string, provedor: string, recebimentoId: string, token: string): string | null {
  const limpa = base.trim().replace(/\/+$/, "");
  if (!URL.canParse(limpa) || new URL(limpa).protocol !== "https:" || !urlPublicaUsavel(limpa)) return null;
  const url = new URL(`${limpa}/api/v1/webhooks/pagamento/${provedor}`);
  url.searchParams.set(PARAMETRO_DO_RECEBIMENTO_NA_URL, recebimentoId);
  url.searchParams.set(PARAMETRO_DO_TOKEN_NA_URL, token);
  return url.toString();
}
