// lib/propostas/total.ts
import type { ProposalItemInput } from "./tipos";


export function calculateTotal(items: readonly ProposalItemInput[]): number {
  return items.reduce((acc, it) => {
    if (it.preco_unitario_cents === null) return acc;
    const subtotal = Math.round(it.quantidade * it.preco_unitario_cents);
    const net = Math.max(0, subtotal - it.desconto_cents);
    return acc + net;
  }, 0);
}
