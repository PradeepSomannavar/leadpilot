


const LIMIT = 500;

const seenItems = new Set<string>();


export function recordLoggedRequestId(ctx?: Record<string, unknown>): void {
  const id = ctx?.requestId;
  if (typeof id !== "string" || id.length === 0) return;

  if (seenItems.size >= LIMIT) {
    const moreOld = seenItems.values().next().value;
    if (moreOld !== undefined) seenItems.delete(moreOld);
  }
  seenItems.add(id);
}


export function requestIdAlreadyLogged(id: string): boolean {
  return seenItems.has(id);
}
