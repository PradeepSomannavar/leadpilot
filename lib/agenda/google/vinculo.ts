import { createHmac, timingSafeEqual } from "node:crypto";

export const NOME_DO_VINCULO = "crm_oauth_bind";

export const BINDING_TTL_S = 10 * 60;

export function signBinding(nonce: string, secret: string): string {
  return createHmac("sha256", secret).update(nonce, "utf8").digest("base64url");
}

export function isBindingValid(
  cookieValue: string | undefined,
  nonce: string,
  secret: string,
): boolean {
  if (!cookieValue || !nonce || !secret) return false;
  const expected = signBinding(nonce, secret);
  const a = Buffer.from(cookieValue, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
