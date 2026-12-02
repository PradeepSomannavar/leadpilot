
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { formatValorDoNegocio } from "@/lib/money";


export interface VendaAnterior {
  leadId: string;
  pipelineId: string;

  pipelineNome: string | null;

  fechadaEm: string | null;
  valorCents: number | null;
  moeda: string | null;
}

export interface DecisaoPelaVenda {

  cliente: boolean;

  posVenda: boolean;

  diasDesdeAVenda: number | null;

  motivo: string | null;
}

const WITHOUT_SALE: DecisaoPelaVenda = {
  cliente: false,
  posVenda: false,
  diasDesdeAVenda: null,
  motivo: null,
};

const ONE_DAY_MS = 86_400_000;


export function diasDesde(closedIn: string | null, now: Date = new Date()): number | null {
  if (!closedIn) return null;
  const when = new Date(closedIn).getTime();
  if (!Number.isFinite(when)) return null;
  return Math.max(0, Math.floor((now.getTime() - when) / ONE_DAY_MS));
}

/** "today" / "1 day ago" / "12 days ago" — without awkward zero or singular. */
function textOfTime(days: number | null): string | null {
  if (days === null) return null;
  if (days === 0) return "today";
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}


export function motivoDaVolta(sale: VendaAnterior, days: number | null): string {
  const parts: string[] = [];
  if (sale.pipelineNome) parts.push(sale.pipelineNome);
  const value =
    typeof sale.valorCents === "number"
      ? formatValorDoNegocio(sale.valorCents, sale.moeda || "BRL")
      : null;
  if (value) parts.push(value);

  const time = textOfTime(days);
  const when = time ? `last sale ${time}` : "last sale recorded";
  return `Customer wrote again · ${when}${parts.length > 0 ? ` (${parts.join(", ")})` : ""}`;
}


export function decidirPelaVenda(entry: {

  pelaVenda: boolean;

  posVendaDias: number;
  venda: VendaAnterior | null;

  agora?: Date;
}): DecisaoPelaVenda {
  const { pelaVenda: bySale, posVendaDias: postSaleDays, venda: sale } = entry;
  if (!bySale || !sale) return WITHOUT_SALE;

  const days = diasDesde(sale.fechadaEm, entry.agora ?? new Date());
  const reason = motivoDaVolta(sale, days);

  if (postSaleDays > 0 && days !== null && days <= postSaleDays) {
    return { cliente: false, posVenda: true, diasDesdeAVenda: days, motivo: reason };
  }
  return { cliente: true, posVenda: false, diasDesdeAVenda: days, motivo: reason };
}


export async function lerVendaAnterior(
  db: SupabaseClient,
  organizationId: string,
  contactId: string,
): Promise<VendaAnterior | null> {
  const { data, error } = await db
    .from("crm_leads")
    .select("id,pipeline_id,closed_at,updated_at,value_cents,currency")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .eq("status", "won")


    .order("closed_at", { ascending: false, nullsFirst: false })
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    logger.warn("[cliente-pela-venda] leitura da última venda falhou", {
      organization_id: organizationId,
      contact_id: contactId,
      error: error.message.slice(0, 160),
    });
    return null;
  }
  if (!data) return null;

  const sale = data as {
    id: string;
    pipeline_id: string;
    closed_at: string | null;
    value_cents: number | null;
    currency: string | null;
  };

  return {
    leadId: sale.id,
    pipelineId: sale.pipeline_id,
    pipelineNome: await nameOfPipeline(db, organizationId, sale.pipeline_id),
    fechadaEm: sale.closed_at,
    valorCents: sale.value_cents,
    moeda: sale.currency,
  };
}


async function nameOfPipeline(
  db: SupabaseClient,
  organizationId: string,
  pipelineId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from("crm_pipelines")
    .select("name")
    .eq("organization_id", organizationId)
    .eq("id", pipelineId)
    .maybeSingle();
  if (error || !data) return null;
  return (data as { name?: string | null }).name ?? null;
}
