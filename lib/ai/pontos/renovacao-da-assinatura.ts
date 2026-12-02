
import { PROVEDOR_POR_ASSINATURA, decidirQuedaDoProvedor } from "./reserva-da-assinatura";
import type { DecisaoDaQueda } from "./reserva-da-assinatura";
import type { TokensDoCodex } from "./pkce-da-assinatura";


export const JANELA_DE_RENOVACAO_MS = 8 * 24 * 60 * 60 * 1000;


export function renovacaoProxima(expiresAt: number | null, now: number = Date.now()): boolean {
  if (expiresAt === null) return false;
  return expiresAt - now <= JANELA_DE_RENOVACAO_MS;
}


export const FRACAO_DA_VIDA_PARA_RENOVAR = 0.1;


export function proximaRenovacaoEm(
  expiresAt: number | null,
  now: number = Date.now(),
): number | null {
  if (expiresAt === null) return null;
  const lifetime = expiresAt - now;

  if (lifetime <= 0) return now;
  return Math.trunc(expiresAt - Math.max(lifetime * FRACAO_DA_VIDA_PARA_RENOVAR, 60_000));
}


export function precisaRenovar(
  tokens: { expires_at: number | null; proxima_renovacao_em?: number | null },
  now: number = Date.now(),
): boolean {
  if (!renovacaoProxima(tokens.expires_at, now)) return false;
  const window = tokens.proxima_renovacao_em;
  if (typeof window === "number") return now >= window;
  return true;
}


export type MotivoDaRecusaDeRenovacao =
  | "refresh_token_revoked"
  | "invalid_grant"
  | "token_expired"
  | "fetch_failed"
  | "timeout"
  | "recusado"
  | "desconhecido";


const REFUSAL_SIGNALS: ReadonlyArray<{ motivo: MotivoDaRecusaDeRenovacao; sinal: RegExp }> = [
  { motivo: "timeout", sinal: /timeout|timed out|aborted|abort/ },
  { motivo: "fetch_failed", sinal: /fetch failed|econnrefused|econnreset|enotfound|network|socket/ },
  { motivo: "refresh_token_revoked", sinal: /revoked|revog/ },
  { motivo: "invalid_grant", sinal: /invalid_grant/ },
  { motivo: "token_expired", sinal: /expir|vencid/ },
];


export function detalheDaRecusaDeRenovacao(error: unknown): MotivoDaRecusaDeRenovacao {
  const tokenReason = (error as { motivo?: unknown } | null)?.motivo;
  if (tokenReason === "refresh_token_revoked") return "refresh_token_revoked";
  const name = (error as { name?: unknown } | null)?.name;
  const text = `${typeof name === "string" ? name : ""} ${
    error instanceof Error ? error.message : String(error)
  }`.toLowerCase();
  for (const { motivo: reason, sinal: signal } of REFUSAL_SIGNALS) {
    if (signal.test(text)) return reason;
  }
  if (tokenReason === "recusado") return "recusado";
  if (tokenReason === "rede") return "fetch_failed";
  return "desconhecido";
}


export async function renovarSeProxima(input: {
  expiraEm: number | null;
  renovar: () => Promise<TokensDoCodex>;
  agora?: number;
}): Promise<boolean> {
  if (!renovacaoProxima(input.expiraEm, input.agora)) return false;
  await input.renovar();
  return true;
}


export async function chamarComRetryUnicoEm401<T>(input: {
  tentar: () => Promise<{ status: number; corpo: T }>;
  renovarApos401: () => Promise<unknown>;
}): Promise<{ status: number; corpo: T; tentativas: number; motivoDaRenovacao?: string }> {
  const first = await input.tentar();
  if (first.status !== 401) return { ...first, tentativas: 1 };
  const decision = await input.renovarApos401();
  if (decision !== null && typeof decision === "object" && (decision as { repetir?: unknown }).repetir === false) {
    const reason = (decision as { motivo?: unknown }).motivo;
    return {
      ...first,
      tentativas: 1,
      motivoDaRenovacao: typeof reason === "string" ? reason : "renovacao_sem_token_novo",
    };
  }
  const second = await input.tentar();
  return { ...second, tentativas: 2 };
}


export function quedaPorTokenRevogado(hasFallbackKey: boolean): DecisaoDaQueda | null {
  return decidirQuedaDoProvedor({
    provider: PROVEDOR_POR_ASSINATURA,
    status: 401,
    detalhe: "refresh_token_revoked",
    temChaveDeReserva: hasFallbackKey,
  });
}
