/** O UUID QUE O MODELO INVENTA PARA "NÃO SEI" — e por que ele não pode virar filtro. */

/** As duas formas que o Zod deixa passar, e as únicas. */
const NIL = "00000000-0000-0000-0000-000000000000";
const MAX = "ffffffff-ffff-ffff-ffff-ffffffffffff";

/** ⚠️ A nil COM MÁSCARA DE VERSÃO também entra. */
function allTheHexEqual(value: string, digit: string): boolean {
  const hex = value.toLowerCase().replace(/-/g, "");
  if (hex.length !== 32) return false;
  // Posição 12 é a versão e 16 é a variante: os dois nibbles que um modelo
  // preenche para o valor "parecer" um uuid.
  return hex
    .split("")
    .every((c, i) => i === 12 || i === 16 || c === digit);
}

/** Este uuid é a forma que um modelo usa para dizer "não sei"? */
export function isPlaceholderUuid(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const v = value.trim().toLowerCase();
  if (v === NIL || v === MAX) return true;
  return allTheHexEqual(v, "0") || allTheHexEqual(v, "f");
}

/**
 * Apaga do payload as chaves em que o modelo pôs um uuid de aterro — e SÓ as
 * que o schema permite estarem ausentes.
 */
export function sanitizePlaceholderUuids(
  shape: Record<string, { safeParse: (v: unknown) => { success: boolean } }>,
  args: Record<string, unknown>,
): { limpos: Record<string, unknown>; descartados: string[] } {
  const clean: Record<string, unknown> = { ...args };
  const discarded: string[] = [];

  for (const [field, value] of Object.entries(args)) {
    if (!isPlaceholderUuid(value)) continue;
    const schemaOfField = shape[field];
    // Campo que o schema não conhece: o Zod vai recusá-lo de qualquer forma.
    if (schemaOfField === undefined) continue;
    // A pergunta que decide, e ela é feita ao SCHEMA: este campo pode faltar?
    if (!schemaOfField.safeParse(undefined).success) continue;
    delete clean[field];
    discarded.push(field);
  }

  return { limpos: clean, descartados: discarded };
}
