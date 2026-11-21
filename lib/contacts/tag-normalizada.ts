/** A MESMA regra de normalização nos dois lados do marcador de contato. */
export const TAMANHO_MAXIMO_DA_TAG = 40;

export function normalizarTag(cru: string): string {
  return cru.trim().toLowerCase().slice(0, TAMANHO_MAXIMO_DA_TAG);
}

/**
 * Normaliza uma LISTA de marcadores como um conjunto: aplica `normalizarTag` em
 * cada um, descarta o que vira vazio, não repete e preserva a ordem da primeira …
 */
export function normalizarTags(cruas: readonly string[]): string[] {
  const vistas = new Set<string>();
  const saida: string[] = [];
  for (const crua of cruas) {
    const tag = normalizarTag(crua);
    if (tag === "" || vistas.has(tag)) continue;
    vistas.add(tag);
    saida.push(tag);
  }
  return saida;
}
