// lib/propostas/precificacao.ts


export type PricingStatus = "missing" | "catalog" | "manual" | "approved";

interface ItemToPrice {
  product_id: string | null;
  preco_unitario_cents: number | null;
}

export function calculatePricingStatus(
  items: readonly ItemToPrice[],
): Exclude<PricingStatus, "approved"> {
  if (items.length === 0) return "missing";
  if (items.some((it) => it.preco_unitario_cents === null)) return "missing";
  if (items.every((it) => it.product_id !== null)) return "catalog";
  return "manual";
}
