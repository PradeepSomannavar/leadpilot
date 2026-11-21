/** Quais campos REALMENTE mudaram numa edição de negócio. */

/**
 * Campos que a máquina escreve junto e que NUNCA são "o que a pessoa alterou".
 * Nomeá-los seria mentir de novo, só que na outra direção.
 */
const DERIVADOS = new Set(["updated_at", "assigned_at", "owner_kind"]);

/** Igualdade para o que aparece num lead: escalares, arrays de tag, jsonb. */
function igual(a: unknown, b: unknown): boolean {
  // `null` e `undefined` são o mesmo estado aqui: "não preenchido".
  const vazio = (v: unknown): boolean => v === null || v === undefined || v === "";
  if (vazio(a) && vazio(b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    // Tags são conjunto, não sequência: reordenar não é alterar.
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

/** Os campos do `patch` cujo valor difere do estado anterior. */
export function camposAlterados(
  patch: Record<string, unknown>,
  anterior: Record<string, unknown>,
): string[] {
  return Object.keys(patch)
    .filter((k) => !DERIVADOS.has(k))
    .filter((k) => !igual(patch[k], anterior[k]));
}
