import type { Stage } from "./types";


export function comparePipelineStages(a: Stage, b: Stage): number {
  if (a.position !== b.position) return a.position - b.position;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}


export function sortPipelineStages<T extends Stage>(stages: readonly T[]): T[] {
  return [...stages].sort(comparePipelineStages);
}


export function stagesToMove<T extends Stage>(
  stages: readonly T[],
  stageCurrentId: string | null | undefined,
): T[] {
  return sortPipelineStages(stages).filter(
    (e) => e.id !== stageCurrentId && !e.is_archived,
  );
}
