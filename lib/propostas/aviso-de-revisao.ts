// lib/propostas/aviso-de-revisao.ts
import type { SupabaseClient } from "@supabase/supabase-js";

import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { logger } from "@/lib/logger";
import { montarDocumentoDaProposta, type PropostaParaDocumento } from "./documento/documento-da-proposta";
import type { ContatoParaDocumento } from "./documento/montar-dados";


export const EVENTO_PROPOSTA_PRONTA_PARA_REVISAO = "proposal.ready_for_review";

const TITLE_MAXIMUM = 80;

export function tituloDoAviso(title: string | null, customer: string | null): string {
  const name = (title ?? "").trim().slice(0, TITLE_MAXIMUM) || "untitled";
  return customer ? `Proposal «${name}» for ${customer} is ready for review` : `Proposal «${name}» is ready for review`;
}

async function contactOfProposal(
  supabase: SupabaseClient,
  organizationId: string,
  contactId: string | null,
): Promise<ContatoParaDocumento | null> {
  if (!contactId) return null;
  const { data } = await supabase
    .from("contacts")
    .select("name, display_name")
    .eq("organization_id", organizationId)
    .eq("id", contactId)
    .maybeSingle();
  return (data as ContatoParaDocumento | null) ?? null;
}

/**
 * Abre o aviso "proposta pronta para revisão" na Central quando a IA
 * rascunha — e, SÓ quando abre um item novo, emite o evento que o aviso no …
 */
export async function avisarQuePropostaPrecisaDeRevisao(
  supabase: SupabaseClient,
  organizationId: string,
  proposalId: string,
): Promise<void> {
  try {
    const { data: existing } = await supabase
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("kind", "proposta_pronta_para_revisao")
      .eq("ref_id", proposalId)
      .eq("status", "open")
      .maybeSingle();
    if (existing) return;

    const { data: row } = await supabase
      .from("crm_proposals")
      .select("titulo, lead_id, contact_id")
      .eq("organization_id", organizationId)
      .eq("id", proposalId)
      .maybeSingle();
    const proposal = row as { titulo: string | null; lead_id: string | null; contact_id: string | null } | null;
    const customer = nomeDoContato(await contactOfProposal(supabase, organizationId, proposal?.contact_id ?? null));

    const { error } = await supabase.from("agent_inbox_items").insert({
      organization_id: organizationId,
      kind: "proposta_pronta_para_revisao",
      severity: "warn",
      title: tituloDoAviso(proposal?.titulo ?? null, customer),
      body: "The AI drafted this proposal. Confirm the template, fill in what's missing in the document and check the prices before sending.",
      ref_kind: "proposal",
      ref_id: proposalId,
      status: "open",
    });
    if (error) {
      logger.error("[aviso-de-revisao] falha ao abrir aviso na Central", { error: error.message, propostaId: proposalId });
      return;
    }

    const { error: errorOfEvent } = await supabase.from("event_log").insert({
      organization_id: organizationId,
      event_type: "proposal.ready_for_review",
      entity_kind: "proposal",
      entity_id: proposalId,
      payload: { proposal_id: proposalId, lead_id: proposal?.lead_id ?? null },
    });
    if (errorOfEvent) {
      logger.warn("[aviso-de-revisao] aviso aberto, mas o evento de notificação não foi gravado", {
        error: errorOfEvent.message,
        propostaId: proposalId,
      });
    }
  } catch (e) {
    logger.error("[aviso-de-revisao] falha inesperada ao abrir aviso", { error: String(e), propostaId: proposalId });
  }
}


export async function resolverAvisoDeRevisaoSeProntaOuEncerrada(
  supabase: SupabaseClient,
  organizationId: string,
  proposalId: string,
  opts: { forcar?: boolean } = {},
): Promise<void> {
  try {
    if (!opts.forcar) {
      const { data } = await supabase
        .from("crm_proposals")
        .select(
          "template_slug, lead_id, pricing_status, secoes_editadas, briefing_json, total_cents, moeda, prazo_dias_uteis, valid_until, created_at, contact_id",
        )
        .eq("organization_id", organizationId)
        .eq("id", proposalId)
        .maybeSingle();
      const proposal = data as (PropostaParaDocumento & { pricing_status: string; contact_id: string | null }) | null;
      if (!proposal || proposal.template_slug === null || proposal.pricing_status === "missing") return;

      const contact = await contactOfProposal(supabase, organizationId, proposal.contact_id);
      const document = await montarDocumentoDaProposta(supabase, organizationId, proposal, contact);
      if (!document || document.camposFaltando.length > 0) return;
    }

    const { error } = await supabase
      .from("agent_inbox_items")
      .update({ status: "resolved", resolved_at: new Date().toISOString() })
      .eq("organization_id", organizationId)
      .eq("kind", "proposta_pronta_para_revisao")
      .eq("ref_id", proposalId)
      .eq("status", "open");
    if (error) {
      logger.error("[aviso-de-revisao] falha ao resolver aviso na Central", { error: error.message, propostaId: proposalId });
    }
  } catch (e) {
    logger.error("[aviso-de-revisao] falha inesperada ao resolver aviso", { error: String(e), propostaId: proposalId });
  }
}
