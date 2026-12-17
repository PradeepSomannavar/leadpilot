import { ApiError } from "@/lib/api/types";


export const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([429, 502, 503, 504]);


export const UNPROCESSED_STATUSES: ReadonlySet<number> = new Set([429, 503]);


export type FailureKind =
  | "tempo_esgotado"
  | "sem_conexao"
  | "servidor"
  | "sessao"
  | "permissao"
  | "pedido_recusado"
  | "desconhecida";

export function isRetryableStatus(status: number): boolean {
  return RETRYABLE_STATUSES.has(status);
}


export function isWriteRetryableStatus(status: number): boolean {
  return UNPROCESSED_STATUSES.has(status);
}


export function isContractError(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    err.status >= 400 &&
    err.status < 500 &&
    !isRetryableStatus(err.status)
  );
}

function errorName(err: unknown): string | null {
  if (typeof err !== "object" || err === null) return null;
  const name = (err as { name?: unknown }).name;
  return typeof name === "string" ? name : null;
}


export function isTransientFailure(err: unknown): boolean {
  if (err instanceof ApiError) return isRetryableStatus(err.status);
  const name = errorName(err);
  return name === "TimeoutError" || name === "TypeError";
}

export function failureKind(err: unknown): FailureKind {
  if (err instanceof ApiError) {
    if (err.status === 401) return "sessao";
    if (err.status === 403) return "permissao";
    if (isRetryableStatus(err.status) || err.status >= 500) return "servidor";
    if (err.status >= 400) return "pedido_recusado";
    return "desconhecida";
  }
  const name = errorName(err);
  if (name === "TimeoutError") return "tempo_esgotado";
  if (name === "TypeError") return "sem_conexao";
  return "desconhecida";
}
