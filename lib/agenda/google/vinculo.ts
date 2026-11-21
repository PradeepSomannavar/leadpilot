/** O VÍNCULO ENTRE O NAVEGADOR E O `state` DO CONSENTIMENTO. */
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * O nome não cita o provedor NEM o produto, e as duas restrições são de gates
 * diferentes:
 */
export const NOME_DO_VINCULO = "crm_oauth_bind";

/** O mesmo teto do `state` (`VALIDADE_DO_ESTADO_MS`). Um não pode durar mais que o outro. */
export const VALIDADE_DO_VINCULO_S = 10 * 60;

/**
 * Assina o nonce do `state`. O segredo é o do servidor, nunca algo derivável do
 * que trafega.
 */
export function assinarVinculo(nonce: string, segredo: string): string {
  return createHmac("sha256", segredo).update(nonce, "utf8").digest("base64url");
}

/** O cookie casa com o `state`? */
export function vinculoConfere(
  valorDoCookie: string | undefined,
  nonce: string,
  segredo: string,
): boolean {
  if (!valorDoCookie || !nonce || !segredo) return false;
  const esperado = assinarVinculo(nonce, segredo);
  const a = Buffer.from(valorDoCookie, "utf8");
  const b = Buffer.from(esperado, "utf8");
  // `timingSafeEqual` lança quando os tamanhos diferem — por isso a checagem
  // vem antes, e não é um atalho de otimização.
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
