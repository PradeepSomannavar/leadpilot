import { ApiError } from "@/lib/api/types";

/** A RÉGUA ÚNICA de "esta falha vale outra tentativa?". */
export const STATUS_QUE_VALE_REPETIR: ReadonlySet<number> = new Set([429, 502, 503, 504]);

/**
 * Os status em que o SERVIDOR DIZ que nada aconteceu — e que por isso a
 * ESCRITA também pode repetir.
 */
export const STATUS_QUE_NAO_PROCESSOU: ReadonlySet<number> = new Set([429, 503]);

/** O que a pessoa na tela precisa saber. São estados DISTINGUÍVEIS de propósito: */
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

/**
 * A leitura pode repetir 429/502/503/504; a escrita, só onde o servidor diz
 * que nada aconteceu. Ver `STATUS_QUE_NAO_PROCESSOU`.
 */
export function statusValeRepetirEscrita(status: number): boolean {
  return STATUS_QUE_NAO_PROCESSOU.has(status);
}

/** Erro de contrato: o pedido em si está errado, e repeti-lo só repete o erro. */
export function ehErroDeContrato(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    err.status >= 400 &&
    err.status < 500 &&
    !statusValeRepetir(err.status)
  );
}

function nomeDoErro(err: unknown): string | null {
  if (typeof err !== "object" || err === null) return null;
  const nome = (err as { name?: unknown }).name;
  return typeof nome === "string" ? nome : null;
}

/** Falha transitória — a única classe que a escada de retentativa pode tocar. */
export function ehFalhaTransitoria(err: unknown): boolean {
  if (err instanceof ApiError) return statusValeRepetir(err.status);
  const nome = nomeDoErro(err);
  return nome === "TimeoutError" || nome === "TypeError";
}

export function tipoDeFalha(err: unknown): TipoDeFalha {
  if (err instanceof ApiError) {
    if (err.status === 401) return "sessao";
    if (err.status === 403) return "permissao";
    if (statusValeRepetir(err.status) || err.status >= 500) return "servidor";
    if (err.status >= 400) return "pedido_recusado";
    return "desconhecida";
  }
  const nome = nomeDoErro(err);
  if (nome === "TimeoutError") return "tempo_esgotado";
  if (nome === "TypeError") return "sem_conexao";
  return "desconhecida";
}
