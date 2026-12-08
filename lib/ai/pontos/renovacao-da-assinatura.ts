
import { SUBSCRIPTION_PROVIDER, decideProviderFailover } from "./reserva-da-assinatura";
import type { FailoverDecision } from "./reserva-da-assinatura";
import type { CodexTokens } from "./pkce-da-assinatura";


export const RENEWAL_WINDOW_MS = 8 * 24 * 60 * 60 * 1000;


export function isRenewalDueSoon(expiresAt: number | null, now: number = Date.now()): boolean {
  if (expiresAt === null) return false;
  return expiresAt - now <= RENEWAL_WINDOW_MS;
}


export const LIFETIME_FRACTION_FOR_RENEWAL = 0.1;


export function nextRenewalAt(
  expiresAt: number | null,
  now: number = Date.now(),
): number | null {
  if (expiresAt === null) return null;
  const lifetime = expiresAt - now;

  if (lifetime <= 0) return now;
  return Math.trunc(expiresAt - Math.max(lifetime * LIFETIME_FRACTION_FOR_RENEWAL, 60_000));
}


export function needsRefresh(
  tokens: { expires_at: number | null; proxima_renovacao_em?: number | null },
  now: number = Date.now(),
): boolean {
  if (!isRenewalDueSoon(tokens.expires_at, now)) return false;
  const window = tokens.proxima_renovacao_em;
  if (typeof window === "number") return now >= window;
  return true;
}


export type RenewalRejectionReason =
  | "refresh_token_revoked"
  | "invalid_grant"
  | "token_expired"
  | "fetch_failed"
  | "timeout"
  | "recusado"
  | "desconhecido";


const REFUSAL_SIGNALS: ReadonlyArray<{ motivo: RenewalRejectionReason; sinal: RegExp }> = [
  { motivo: "timeout", sinal: /timeout|timed out|aborted|abort/ },
  { motivo: "fetch_failed", sinal: /fetch failed|econnrefused|econnreset|enotfound|network|socket/ },
  { motivo: "refresh_token_revoked", sinal: /revoked|revog/ },
  { motivo: "invalid_grant", sinal: /invalid_grant/ },
  { motivo: "token_expired", sinal: /expir|vencid/ },
];


export function renewalRejectionDetail(error: unknown): RenewalRejectionReason {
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


export async function renewIfDue(input: {
  expiraEm: number | null;
  renovar: () => Promise<CodexTokens>;
  agora?: number;
}): Promise<boolean> {
  if (!isRenewalDueSoon(input.expiraEm, input.agora)) return false;
  await input.renovar();
  return true;
}


export async function callWithSingleRetryOn401<T>(input: {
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


export function isRevokedTokenFailure(hasFallbackKey: boolean): FailoverDecision | null {
  return decideProviderFailover({
    provider: SUBSCRIPTION_PROVIDER,
    status: 401,
    detalhe: "refresh_token_revoked",
    temChaveDeReserva: hasFallbackKey,
  });
}
