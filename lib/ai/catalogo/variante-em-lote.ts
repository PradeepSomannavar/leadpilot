/** VARIANTE EM LOTE NÃO CONVERSA. */
const SUFIXO_EM_LOTE = ":batch";

export function ehVarianteEmLote(modelId: string | null | undefined): boolean {
  return typeof modelId === "string" && modelId.trim().toLowerCase().endsWith(SUFIXO_EM_LOTE);
}
