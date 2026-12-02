// lib/propostas/itens.ts
import type { SupabaseClient } from "@supabase/supabase-js";

import { calcularPricingStatus, type PricingStatus } from "./precificacao";
import { buscarPrecoDoCatalogo } from "./preco-do-catalogo";
import { calcularTotal } from "./total";
import type { ProposalItemInput } from "./tipos";

export interface ItemResolvido {
  product_id: string | null;
  descricao: string;
  quantidade: number;
  preco_unitario_cents: number | null;
  desconto_cents: number;
  position: number;
}

export type ResolverItensResultado =
  | { ok: true; itens: ItemResolvido[]; totalCents: number; pricingStatus: Exclude<PricingStatus, "approved"> }
  | { ok: false; motivo: string };


export async function resolverItensDaProposta(
  db: SupabaseClient,
  organizationId: string,
  items: readonly ProposalItemInput[],
  currencyOfProposal: string,
): Promise<ResolverItensResultado> {
  const resolved: ItemResolvido[] = [];
  for (const it of items) {
    if (it.product_id) {
      const ofCatalog = await buscarPrecoDoCatalogo(db, organizationId, it.product_id);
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
    totalCents: calcularTotal(resolved),
    pricingStatus: calcularPricingStatus(resolved),
  };
}
