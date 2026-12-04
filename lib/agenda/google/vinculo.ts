import { createHmac, timingSafeEqual } from "node:crypto";

export const NOME_DO_VINCULO = "crm_oauth_bind";

export const VALIDADE_DO_VINCULO_S = 10 * 60;

export function assinarVinculo(nonce: string, secret: string): string {
  return createHmac("sha256", secret).update(nonce, "utf8").digest("base64url");
}

export function vinculoConfere(
  cookieValue: string | undefined,
  nonce: string,
  secret: string,
): boolean {
  if (!cookieValue || !nonce || !secret) return false;
  const expected = assinarVinculo(nonce, secret);
  const a = Buffer.from(cookieValue, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
