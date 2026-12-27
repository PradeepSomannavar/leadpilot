
const NIL = "00000000-0000-0000-0000-000000000000";
const MAX = "ffffffff-ffff-ffff-ffff-ffffffffffff";

function allTheHexEqual(value: string, digit: string): boolean {
  const hex = value.toLowerCase().replace(/-/g, "");
  if (hex.length !== 32) return false;
  return hex
    .split("")
    .every((c, i) => i === 12 || i === 16 || c === digit);
}

export function isPlaceholderUuid(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const v = value.trim().toLowerCase();
  if (v === NIL || v === MAX) return true;
  return allTheHexEqual(v, "0") || allTheHexEqual(v, "f");
}

export function sanitizePlaceholderUuids(
  shape: Record<string, { safeParse: (v: unknown) => { success: boolean } }>,
  args: Record<string, unknown>,
): { limpos: Record<string, unknown>; descartados: string[] } {
  const clean: Record<string, unknown> = { ...args };
  const discarded: string[] = [];

  for (const [field, value] of Object.entries(args)) {
    if (!isPlaceholderUuid(value)) continue;
    const schemaOfField = shape[field];
    if (schemaOfField === undefined) continue;
    if (!schemaOfField.safeParse(undefined).success) continue;
    delete clean[field];
    discarded.push(field);
  }

  return { limpos: clean, descartados: discarded };
}
