
import { ORDEM_PADRAO, type CriterioDeOrdenacao } from "./tabela-de-campanhas";

export const CHAVE_DA_ORDEM = "meta-ads:ordem-das-campanhas:v1";

const CRITERIA: readonly CriterioDeOrdenacao[] = ["mais_recentes", "mais_antigas", "status"];

type StorageLocal = Pick<Storage, "getItem" | "setItem">;


export function armazenamentoLocal(): StorageLocal | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}


export function criterioLembrado(value: unknown): CriterioDeOrdenacao {
  return typeof value === "string" && (CRITERIA as readonly string[]).includes(value)
    ? (value as CriterioDeOrdenacao)
    : ORDEM_PADRAO;
}


export function lerOrdemLembrada(storage: StorageLocal | null): CriterioDeOrdenacao {
  if (!storage) return ORDEM_PADRAO;
  try {
    return criterioLembrado(storage.getItem(CHAVE_DA_ORDEM));
  } catch {
    return ORDEM_PADRAO;
  }
}


export function gravarOrdemLembrada(
  storage: StorageLocal | null,
  criterion: CriterioDeOrdenacao,
): void {
  if (!storage) return;
  try {
    storage.setItem(CHAVE_DA_ORDEM, criterioLembrado(criterion));
  } catch {
    // Aba privada ou quota cheia: a troca continua valendo até o F5.
  }
}
