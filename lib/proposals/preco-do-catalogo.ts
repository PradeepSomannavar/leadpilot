// lib/proposals/preco-do-catalogo.ts
import type { SupabaseClient } from "@supabase/supabase-js";

export interface CatalogPrice {
  preco_cents: number;
  moeda: string;
}

/**
 * Preço de item de proposta com `product_id` NUNCA vem do chamador — vem
 * daqui. `organization_id` e `ativo = true` no mesmo SELECT:
 */
export async function fetchCatalogPrice(
  db: SupabaseClient,
  organizationId: string,
  productId: string,
): Promise<CatalogPrice | null> {
  const { data } = await db
    .from("catalog_products")
    .select("preco_cents, moeda")
    .eq("organization_id", organizationId)
    .eq("id", productId)
    .eq("ativo", true)
    .maybeSingle();
  return data ? (data as CatalogPrice) : null;
}
