
export function soChavesAlteradas(
  loaded: Record<string, unknown> | null | undefined,
  current: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const before = loaded ?? {};
  const now = current ?? {};
  const output: Record<string, unknown> = {};
  for (const key of Object.keys(now)) {
    const value = now[key];
    if (equal(before[key], value)) continue;


    output[key] = value === undefined ? null : value;
  }
  return output;
}


function missing(v: unknown): boolean {
  return v === null || v === undefined;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (missing(a) && missing(b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => equal(item, b[i]));
  }
  if (isObject(a) && isObject(b)) {
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    return keys.every((k) => k in b && equal(a[k], b[k]));
  }
  return false;
}
