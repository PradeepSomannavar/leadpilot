/**
 * QUEM JÁ COMPROU NÃO É CAPTAÇÃO (#3644) — a regra, pura, e a leitura da última
 * venda.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { formatValorDoNegocio } from "@/lib/money";

/** A última venda do contato, como o roteamento precisa dela. */
export interface VendaAnterior {
  leadId: string;
  pipelineId: string;
  /** Nome do funil da venda, só para o texto da timeline. Pode faltar. */
  pipelineNome: string | null;
  /** `crm_leads.closed_at` — o dia em que o ganho foi marcado. */
  fechadaEm: string | null;
  valorCents: number | null;
  moeda: string | null;
}

export interface DecisaoPelaVenda {
  /** Conta como cliente (o chamador soma isto ao critério da agenda). */
  cliente: boolean;
  /** Dentro da janela de pós-venda: não abre negócio nenhum. */
  posVenda: boolean;
  /** Dias desde a última venda; `null` quando não há venda ou data legível. */
  diasDesdeAVenda: number | null;
  /** Texto para a atividade do negócio novo; `null` sem venda. */
  motivo: string | null;
}

const SEM_VENDA: DecisaoPelaVenda = {
  cliente: false,
  posVenda: false,
  diasDesdeAVenda: null,
  motivo: null,
};

const UM_DIA_MS = 86_400_000;

/** Dias inteiros entre a venda e agora, nunca negativos. */
export function diasDesde(fechadaEm: string | null, agora: Date = new Date()): number | null {
  if (!fechadaEm) return null;
  const quando = new Date(fechadaEm).getTime();
  if (!Number.isFinite(quando)) return null;
  return Math.max(0, Math.floor((agora.getTime() - quando) / UM_DIA_MS));
}

/** "today" / "1 day ago" / "12 days ago" — without awkward zero or singular. */
function textoDoTempo(dias: number | null): string | null {
  if (dias === null) return null;
  if (dias === 0) return "today";
  return `${dias} ${dias === 1 ? "day" : "days"} ago`;
}

/** O texto que a timeline mostra na atividade `lead_created`: */
export function motivoDaVolta(venda: VendaAnterior, dias: number | null): string {
  const partes: string[] = [];
  if (venda.pipelineNome) partes.push(venda.pipelineNome);
  const valor =
    typeof venda.valorCents === "number"
      ? formatValorDoNegocio(venda.valorCents, venda.moeda || "BRL")
      : null;
  if (valor) partes.push(valor);

  const tempo = textoDoTempo(dias);
  const quando = tempo ? `last sale ${tempo}` : "last sale recorded";
  return `Customer wrote again · ${quando}${partes.length > 0 ? ` (${partes.join(", ")})` : ""}`;
}

/** A REGRA, sem banco. Três perguntas, nesta ordem: */
export function decidirPelaVenda(entrada: {
  /** `settings.crm.cliente_pela_venda`. */
  pelaVenda: boolean;
  /** `settings.crm.pos_venda_dias` — já saneado (0–365). */
  posVendaDias: number;
  venda: VendaAnterior | null;
  /** Injetável para o teste não depender do relógio. */
  agora?: Date;
}): DecisaoPelaVenda {
  const { pelaVenda, posVendaDias, venda } = entrada;
  if (!pelaVenda || !venda) return SEM_VENDA;

  const dias = diasDesde(venda.fechadaEm, entrada.agora ?? new Date());
  const motivo = motivoDaVolta(venda, dias);

  if (posVendaDias > 0 && dias !== null && dias <= posVendaDias) {
    return { cliente: false, posVenda: true, diasDesdeAVenda: dias, motivo };
  }
  return { cliente: true, posVenda: false, diasDesdeAVenda: dias, motivo };
}

/** A última venda GANHA do contato, em qualquer funil da organização. */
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
    // Ganho sem `closed_at` (linha antiga, importada) não pode vencer a venda de
    // ontem: os nulos vão para o fim, e a data de atualização desempata.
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

  const venda = data as {
    id: string;
    pipeline_id: string;
    closed_at: string | null;
    value_cents: number | null;
    currency: string | null;
  };

  return {
    leadId: venda.id,
    pipelineId: venda.pipeline_id,
    pipelineNome: await nomeDoFunil(db, organizationId, venda.pipeline_id),
    fechadaEm: venda.closed_at,
    valorCents: venda.value_cents,
    moeda: venda.currency,
  };
}

/**
 * O nome do funil da venda, só para o texto. `null` em qualquer tropeço — o
 * motivo perde o parêntese e o roteamento não depende disto.
 */
async function nomeDoFunil(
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
