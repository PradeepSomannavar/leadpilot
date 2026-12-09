
import { DEFAULT_ORDER, type SortCriterion } from "./tabela-de-campanhas";

export const SORT_KEY = "meta-ads:ordem-das-campanhas:v1";

const CRITERIA: readonly SortCriterion[] = ["mais_recentes", "mais_antigas", "status"];

type StorageLocal = Pick<Storage, "getItem" | "setItem">;


export function getLocalStorage(): StorageLocal | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}


export function rememberedCriterion(value: unknown): SortCriterion {
  return typeof value === "string" && (CRITERIA as readonly string[]).includes(value)
    ? (value as SortCriterion)
    : DEFAULT_ORDER;
}


export function readRememberedSort(storage: StorageLocal | null): SortCriterion {
  if (!storage) return DEFAULT_ORDER;
  try {
    return rememberedCriterion(storage.getItem(SORT_KEY));
  } catch {
    return DEFAULT_ORDER;
  }
}


export function saveRememberedSort(
  storage: StorageLocal | null,
  criterion: SortCriterion,
): void {
  if (!storage) return;
  try {
    storage.setItem(SORT_KEY, rememberedCriterion(criterion));
  } catch {
    // Aba privada ou quota cheia: a troca continua valendo até o F5.
  }
}
