// lib/propostas/total.ts
import type { ProposalItemInput } from "./tipos";

/**
 * Total em centavos. Item sem preço (§5.2, "a definir") não entra na soma —
 * nem ele, nem o desconto dele.
 */
export function calcularTotal(itens: readonly ProposalItemInput[]): number {
  return itens.reduce((acc, it) => {
    if (it.preco_unitario_cents === null) return acc;
    const subtotal = Math.round(it.quantidade * it.preco_unitario_cents);
    const liquido = Math.max(0, subtotal - it.desconto_cents);
    return acc + liquido;
  }, 0);
}
