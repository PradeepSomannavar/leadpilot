

/**
 * A etiqueta como o recorte a entende: sem espaços nas pontas e sem a string
 * vazia. `null` = sem recorte (nenhuma conversa sai da conta).
 */
export function normalizarEtiqueta(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const clean = raw.trim();
  return clean === "" ? null : clean;
}


export function contatoCarregaEtiqueta(
  tags: readonly string[] | null | undefined,
  tagLocal: string | null | undefined,
): boolean {
  const target = normalizarEtiqueta(tagLocal);
  if (target === null || !Array.isArray(tags)) return false;
  const requested = target.toLowerCase();
  return tags.some(
    (tag) => typeof tag === "string" && tag.trim().toLowerCase() === requested,
  );
}


export function mediana(sample: readonly number[]): number | null {
  if (!Array.isArray(sample) || sample.length === 0) return null;
  const sorted = [...sample].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}
