


export const LEADS_POR_REQUISICAO = 50;


export function lotesDeIds<T>(ids: readonly T[]): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < ids.length; i += LEADS_POR_REQUISICAO) {
    batches.push(ids.slice(i, i + LEADS_POR_REQUISICAO));
  }
  return batches;
}


export function intervaloDaColuna(
  sorted: readonly string[],
  anchorId: string | null,
  targetId: string,
): string[] {
  const target = sorted.indexOf(targetId);
  if (target < 0) return [];
  const anchor = anchorId == null ? -1 : sorted.indexOf(anchorId);
  if (anchor < 0) return [targetId];
  const start = Math.min(anchor, target);
  const end = Math.max(anchor, target);
  return sorted.slice(start, end + 1);
}
