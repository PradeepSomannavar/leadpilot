/** A URL que o PROCESSO DO SERVIDOR usa para falar com o Supabase (#1082). */
import { logger } from "@/lib/logger";

/** Só HTTP(S) serve: o valor alimenta `fetch` do Node e do Edge, e um `file://`
 * ou um esquema inventado chegaria ao SDK como base de rotas do PostgREST. */
const E_HTTPS = /^https:\/\//i;
const E_HTTP = /^http:\/\//i;

/** O valor que a INSTALAÇÃO escreveu serve de chave do aviso único. */
const avisoDaUrlInvalida = new Set<string>();

/** Nomes das variáveis, nunca os valores: a URL pode vir com credencial na
 * authority (`http://user:senha@kong:8000`) e log de instalação é log público. */
function avisarUrlRecusada(chave: string, valor: string): void {
  if (avisoDaUrlInvalida.has(chave)) return;
  avisoDaUrlInvalida.add(chave);
  logger.warn(
    "url do Supabase do servidor recusada: o valor não é um endereço http(s) absoluto — " +
      "vale a URL pública, como antes. Escreva com esquema, começando por http:// ou https://",
    {
      variavel: chave,
      formato: E_HTTPS.test(valor) || E_HTTP.test(valor) ? "esquema-recusado" : "sem-esquema",
    },
  );
}

/**
 * A URL que o servidor usa: a server-only quando ela é utilizável, a pública
 * quando não há nada melhor.
 */
export function urlDoSupabaseNoServidor(configurada: string | undefined, publica: string): string {
  const crua = (configurada ?? "").trim();
  if (!crua) return publica;

  if (!E_HTTPS.test(crua) && !E_HTTP.test(crua)) {
    avisarUrlRecusada("SUPABASE_SERVER_URL", crua);
    return publica;
  }

  return crua.replace(/\/+$/, "");
}

/** Só para os testes: o aviso é único por variável, e cada caso precisa de um. */
export function __resetAvisoDaUrlDoServidor(): void {
  avisoDaUrlInvalida.clear();
}
