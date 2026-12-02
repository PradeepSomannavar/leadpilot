import { ApiError } from "@/lib/api/types";


export const STATUS_QUE_VALE_REPETIR: ReadonlySet<number> = new Set([429, 502, 503, 504]);


export const STATUS_QUE_NAO_PROCESSOU: ReadonlySet<number> = new Set([429, 503]);


export type TipoDeFalha =
  | "tempo_esgotado"
  | "sem_conexao"
  | "servidor"
  | "sessao"
  | "permissao"
  | "pedido_recusado"
  | "desconhecida";

export function statusValeRepetir(status: number): boolean {
  return STATUS_QUE_VALE_REPETIR.has(status);
}


export function statusValeRepetirEscrita(status: number): boolean {
  return STATUS_QUE_NAO_PROCESSOU.has(status);
}


export function ehErroDeContrato(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    err.status >= 400 &&
    err.status < 500 &&
    !statusValeRepetir(err.status)
  );
}

function errorName(err: unknown): string | null {
  if (typeof err !== "object" || err === null) return null;
  const name = (err as { name?: unknown }).name;
  return typeof name === "string" ? name : null;
}


export function ehFalhaTransitoria(err: unknown): boolean {
  if (err instanceof ApiError) return statusValeRepetir(err.status);
  const name = errorName(err);
  return name === "TimeoutError" || name === "TypeError";
}

export function tipoDeFalha(err: unknown): TipoDeFalha {
  if (err instanceof ApiError) {
    if (err.status === 401) return "sessao";
    if (err.status === 403) return "permissao";
    if (statusValeRepetir(err.status) || err.status >= 500) return "servidor";
    if (err.status >= 400) return "pedido_recusado";
    return "desconhecida";
  }
  const name = errorName(err);
  if (name === "TimeoutError") return "tempo_esgotado";
  if (name === "TypeError") return "sem_conexao";
  return "desconhecida";
}
