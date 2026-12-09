// lib/proposals/itens.ts
import type { SupabaseClient } from "@supabase/supabase-js";

import { calculatePricingStatus, type PricingStatus } from "./precificacao";
import { fetchCatalogPrice } from "./preco-do-catalogo";
import { calculateTotal } from "./total";
import type { ProposalItemInput } from "./tipos";

export interface ResolvedItem {
  product_id: string | null;
  descricao: string;
  quantidade: number;
  preco_unitario_cents: number | null;
  desconto_cents: number;
  position: number;
}

export type ResolveItemsResult =
  | { ok: true; itens: ResolvedItem[]; totalCents: number; pricingStatus: Exclude<PricingStatus, "approved"> }
  | { ok: false; motivo: string };


export async function resolveProposalItems(
  db: SupabaseClient,
  organizationId: string,
  items: readonly ProposalItemInput[],
  currencyOfProposal: string,
): Promise<ResolveItemsResult> {
  const resolved: ResolvedItem[] = [];
  for (const it of items) {
    if (it.product_id) {
      const ofCatalog = await fetchCatalogPrice(db, organizationId, it.product_id);
      if (!ofCatalog) {
        return {
          ok: false,
          motivo: `Product for item "${it.descricao}" not found in this organization's catalog.`,
        };
      }
      // D11 — nunca converte, recusa. Uma conversão silenciosa mudaria o

      if (ofCatalog.moeda !== currencyOfProposal) {
        return {
          ok: false,
          motivo: `Product for item "${it.descricao}" is in currency ${ofCatalog.moeda}, but this proposal is in ${currencyOfProposal}.`,
        };
      }
      resolved.push({
        product_id: it.product_id,
        descricao: it.descricao,
        quantidade: it.quantidade,
        preco_unitario_cents: ofCatalog.preco_cents,
        desconto_cents: it.desconto_cents,
        position: it.position,
      });
    } else {
      resolved.push({
        product_id: null,
        descricao: it.descricao,
        quantidade: it.quantidade,
        preco_unitario_cents: it.preco_unitario_cents,
        desconto_cents: it.desconto_cents,
        position: it.position,
      });
    }
  }
  return {
    ok: true,
    itens: resolved,
    totalCents: calculateTotal(resolved),
    pricingStatus: calculatePricingStatus(resolved),
  };
}
