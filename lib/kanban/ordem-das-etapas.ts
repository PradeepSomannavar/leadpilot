import type { Stage } from "./types";


export function compararEtapasDoFunil(a: Stage, b: Stage): number {
  if (a.position !== b.position) return a.position - b.position;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}


export function ordenarEtapasDoFunil<T extends Stage>(stages: readonly T[]): T[] {
  return [...stages].sort(compararEtapasDoFunil);
}


export function etapasParaMover<T extends Stage>(
  stages: readonly T[],
  stageCurrentId: string | null | undefined,
): T[] {
  return ordenarEtapasDoFunil(stages).filter(
    (e) => e.id !== stageCurrentId && !e.is_archived,
  );
}
