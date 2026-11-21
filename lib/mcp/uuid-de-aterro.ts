/** O UUID QUE O MODELO INVENTA PARA "NÃO SEI" — e por que ele não pode virar filtro. */

/** As duas formas que o Zod deixa passar, e as únicas. */
const NIL = "00000000-0000-0000-0000-000000000000";
const MAX = "ffffffff-ffff-ffff-ffff-ffffffffffff";

/** ⚠️ A nil COM MÁSCARA DE VERSÃO também entra. */
function todosOsHexIguais(valor: string, digito: string): boolean {
  const hex = valor.toLowerCase().replace(/-/g, "");
  if (hex.length !== 32) return false;
  // Posição 12 é a versão e 16 é a variante: os dois nibbles que um modelo
  // preenche para o valor "parecer" um uuid.
  return hex
    .split("")
    .every((c, i) => i === 12 || i === 16 || c === digito);
}

/** Este uuid é a forma que um modelo usa para dizer "não sei"? */
export function ehUuidDeAterro(valor: unknown): boolean {
  if (typeof valor !== "string") return false;
  const v = valor.trim().toLowerCase();
  if (v === NIL || v === MAX) return true;
  return todosOsHexIguais(v, "0") || todosOsHexIguais(v, "f");
}

/**
 * Apaga do payload as chaves em que o modelo pôs um uuid de aterro — e SÓ as
 * que o schema permite estarem ausentes.
 */
export function higienizarUuidsDeAterro(
  shape: Record<string, { safeParse: (v: unknown) => { success: boolean } }>,
  args: Record<string, unknown>,
): { limpos: Record<string, unknown>; descartados: string[] } {
  const limpos: Record<string, unknown> = { ...args };
  const descartados: string[] = [];

  for (const [campo, valor] of Object.entries(args)) {
    if (!ehUuidDeAterro(valor)) continue;
    const schemaDoCampo = shape[campo];
    // Campo que o schema não conhece: o Zod vai recusá-lo de qualquer forma.
    if (schemaDoCampo === undefined) continue;
    // A pergunta que decide, e ela é feita ao SCHEMA: este campo pode faltar?
    if (!schemaDoCampo.safeParse(undefined).success) continue;
    delete limpos[campo];
    descartados.push(campo);
  }

  return { limpos, descartados };
}
