/** A RENOVAÇÃO DO LOGIN DO CODEX — antes de vencer, uma vez só, nunca em rota. */
import { PROVEDOR_POR_ASSINATURA, decidirQuedaDoProvedor } from "./reserva-da-assinatura";
import type { DecisaoDaQueda } from "./reserva-da-assinatura";
import type { TokensDoCodex } from "./pkce-da-assinatura";

/** A folga: renovar quando faltam 8 dias ou menos para o token vencer. */
export const JANELA_DE_RENOVACAO_MS = 8 * 24 * 60 * 60 * 1000;

/**
 * Está na hora de renovar? `null` (provedor não disse quando vence) nunca decide
 * por conta própria: renovar sem precisar troca um refresh_token bom por nada.
 */
export function renovacaoProxima(expiraEm: number | null, agora: number = Date.now()): boolean {
  if (expiraEm === null) return false;
  return expiraEm - agora <= JANELA_DE_RENOVACAO_MS;
}

/** A ROTAÇÃO É UMA POR JANELA — E A JANELA É DO TOKEN NOVO (#3371, fatia 5). */
export const FRACAO_DA_VIDA_PARA_RENOVAR = 0.1;

/**
 * Quando este par pode ser rotacionado de novo. `null` quando o provedor não
 * disse quando vence — e aí quem decide é `renovacaoProxima`, como antes.
 */
export function proximaRenovacaoEm(
  expiraEm: number | null,
  agora: number = Date.now(),
): number | null {
  if (expiraEm === null) return null;
  const vida = expiraEm - agora;
  // Já vencido (ou vencendo agora): não há fatia final a esperar.
  if (vida <= 0) return agora;
  return Math.trunc(expiraEm - Math.max(vida * FRACAO_DA_VIDA_PARA_RENOVAR, 60_000));
}

/** Está na hora de rotacionar ESTE par? Duas condições, e as duas precisam valer: */
export function precisaRenovar(
  tokens: { expires_at: number | null; proxima_renovacao_em?: number | null },
  agora: number = Date.now(),
): boolean {
  if (!renovacaoProxima(tokens.expires_at, agora)) return false;
  const janela = tokens.proxima_renovacao_em;
  if (typeof janela === "number") return agora >= janela;
  return true;
}

/**
 * POR QUE a renovação foi recusada — o vocabulário que a credencial passa a
 * guardar (#3371, fatia 3).
 */
export type MotivoDaRecusaDeRenovacao =
  | "refresh_token_revoked"
  | "invalid_grant"
  | "token_expired"
  | "fetch_failed"
  | "timeout"
  | "recusado"
  | "desconhecido";

/** Sinais, em ordem de prioridade — os primeiros são mais específicos. */
const SINAIS_DA_RECUSA: ReadonlyArray<{ motivo: MotivoDaRecusaDeRenovacao; sinal: RegExp }> = [
  { motivo: "timeout", sinal: /timeout|timed out|aborted|abort/ },
  { motivo: "fetch_failed", sinal: /fetch failed|econnrefused|econnreset|enotfound|network|socket/ },
  { motivo: "refresh_token_revoked", sinal: /revoked|revog/ },
  { motivo: "invalid_grant", sinal: /invalid_grant/ },
  { motivo: "token_expired", sinal: /expir|vencid/ },
];

/**
 * Traduz o erro da renovação no rótulo do motivo. Puro e sem rede: é a única
 * parte desta decisão que precisa de casos, e ela é testada sem banco.
 */
export function detalheDaRecusaDeRenovacao(erro: unknown): MotivoDaRecusaDeRenovacao {
  const motivoDoToken = (erro as { motivo?: unknown } | null)?.motivo;
  if (motivoDoToken === "refresh_token_revoked") return "refresh_token_revoked";
  const nome = (erro as { name?: unknown } | null)?.name;
  const texto = `${typeof nome === "string" ? nome : ""} ${
    erro instanceof Error ? erro.message : String(erro)
  }`.toLowerCase();
  for (const { motivo, sinal } of SINAIS_DA_RECUSA) {
    if (sinal.test(texto)) return motivo;
  }
  if (motivoDoToken === "recusado") return "recusado";
  if (motivoDoToken === "rede") return "fetch_failed";
  return "desconhecido";
}

/** Renova só se a janela abriu. Devolve `true` quando renovou. */
export async function renovarSeProxima(entrada: {
  expiraEm: number | null;
  renovar: () => Promise<TokensDoCodex>;
  agora?: number;
}): Promise<boolean> {
  if (!renovacaoProxima(entrada.expiraEm, entrada.agora)) return false;
  await entrada.renovar();
  return true;
}

/** O retry ÚNICO em 401: renova uma vez e tenta de novo uma vez. */
export async function chamarComRetryUnicoEm401<T>(entrada: {
  tentar: () => Promise<{ status: number; corpo: T }>;
  renovarApos401: () => Promise<unknown>;
}): Promise<{ status: number; corpo: T; tentativas: number; motivoDaRenovacao?: string }> {
  const primeira = await entrada.tentar();
  if (primeira.status !== 401) return { ...primeira, tentativas: 1 };
  const decisao = await entrada.renovarApos401();
  if (decisao !== null && typeof decisao === "object" && (decisao as { repetir?: unknown }).repetir === false) {
    const motivo = (decisao as { motivo?: unknown }).motivo;
    return {
      ...primeira,
      tentativas: 1,
      motivoDaRenovacao: typeof motivo === "string" ? motivo : "renovacao_sem_token_novo",
    };
  }
  const segunda = await entrada.tentar();
  return { ...segunda, tentativas: 2 };
}

/**
 * `refresh_token_revoked` virando decisão de queda — pelas funções que já
 * existem, sem mudar a semântica delas:
 */
export function quedaPorTokenRevogado(temChaveDeReserva: boolean): DecisaoDaQueda | null {
  return decidirQuedaDoProvedor({
    provider: PROVEDOR_POR_ASSINATURA,
    status: 401,
    detalhe: "refresh_token_revoked",
    temChaveDeReserva,
  });
}
