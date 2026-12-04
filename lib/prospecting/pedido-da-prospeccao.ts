export const PREFIXO_DO_PEDIDO_DA_PROSPECCAO = "prospecting:";

export function pedidoDaProspeccao(id: string): string {
  return `${PREFIXO_DO_PEDIDO_DA_PROSPECCAO}${id}`;
}
