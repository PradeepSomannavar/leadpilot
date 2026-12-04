


export function primeiroNomeDeQuemEnviou(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const clean = name.trim();
  if (!clean) return null;


  const first = clean.split(/\s+/)[0] ?? "";
  return first.length > 0 ? first : null;
}
