/** O CARIMBO DO PEDIDO DOS EVENTOS QUE A PROSPECÇÃO EMITE (#3072). */
export const PREFIXO_DO_PEDIDO_DA_PROSPECCAO = "prospecting:";

/** O `request_id` de um evento nascido da prospecção — NUNCA `rule:`. */
export function pedidoDaProspeccao(id: string): string {
  return `${PREFIXO_DO_PEDIDO_DA_PROSPECCAO}${id}`;
}
