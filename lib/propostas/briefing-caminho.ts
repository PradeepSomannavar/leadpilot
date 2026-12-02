// lib/propostas/briefing-caminho.ts

export function definirCaminho(obj: Record<string, unknown>, path: string, value: string): Record<string, unknown> {
  const [first, ...rest] = path.split(".");
  if (rest.length === 0) {
    return { ...obj, [first!]: value };
  }
  const current = obj[first!];
  const sub = current && typeof current === "object" && !Array.isArray(current) ? (current as Record<string, unknown>) : {};
  return { ...obj, [first!]: definirCaminho(sub, rest.join("."), value) };
}
