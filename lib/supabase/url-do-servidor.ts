import { logger } from "@/lib/logger";

const IS_HTTPS = /^https:\/\//i;
const IS_HTTP = /^http:\/\//i;

const noticeOfUrlInvalid = new Set<string>();

/** Nomes das variáveis, nunca os valores: a URL pode vir com credencial na
 * authority (`http://user:senha@kong:8000`) e log de instalação é log público. */
function notifyUrlRejected(key: string, value: string): void {
  if (noticeOfUrlInvalid.has(key)) return;
  noticeOfUrlInvalid.add(key);
  logger.warn(
    "url do Supabase do servidor recusada: o valor não é um endereço http(s) absoluto — " +
      "vale a URL pública, como antes. Escreva com esquema, começando por http:// ou https://",
    {
      variavel: key,
      formato: IS_HTTPS.test(value) || IS_HTTP.test(value) ? "esquema-recusado" : "sem-esquema",
    },
  );
}

export function urlDoSupabaseNoServidor(configured: string | undefined, publishes: string): string {
  const raw = (configured ?? "").trim();
  if (!raw) return publishes;

  if (!IS_HTTPS.test(raw) && !IS_HTTP.test(raw)) {
    notifyUrlRejected("SUPABASE_SERVER_URL", raw);
    return publishes;
  }

  return raw.replace(/\/+$/, "");
}

export function __resetAvisoDaUrlDoServidor(): void {
  noticeOfUrlInvalid.clear();
}
