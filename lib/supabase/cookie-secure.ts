import { env } from "@/lib/env";

/**
 * Secure do cookie de sessão derivado do PROTOCOLO da URL pública do app —
 * não de NODE_ENV. Motivo (achado nº 8 do deploy VPS):
 */
export function cookieSecure(): boolean {
  return env.NEXT_PUBLIC_APP_URL.startsWith("https://");
}
