


const DERIVED = new Set(["updated_at", "assigned_at", "owner_kind"]);


function equal(a: unknown, b: unknown): boolean {

  const empty = (v: unknown): boolean => v === null || v === undefined || v === "";
  if (empty(a) && empty(b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {

    if (a.length !== b.length) return false;
    const sa = [...a].map(String).sort();
    const sb = [...b].map(String).sort();
    return sa.every((v, i) => v === sb[i]);
  }
  if (a instanceof Date || b instanceof Date) {
    return new Date(a as string).getTime() === new Date(b as string).getTime();
  }
  if (typeof a === "object" && typeof b === "object" && a !== null && b !== null) {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return a === b;
}


export function camposAlterados(
  patch: Record<string, unknown>,
  previous: Record<string, unknown>,
): string[] {
  return Object.keys(patch)
    .filter((k) => !DERIVED.has(k))
    .filter((k) => !equal(patch[k], previous[k]));
}
