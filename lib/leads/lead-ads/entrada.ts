
import type { SupabaseClient } from "@supabase/supabase-js";

import type { ApiError } from "@/lib/api/types";
import { encontrarContatoPorTelefoneComNome } from "@/lib/channels/contato-por-telefone";
import { canonicalPhoneBR } from "@/lib/channels/phone-variants";
import { logger } from "@/lib/logger";
import { motivoDaRecusaDaCriacao, registrarCaptacao } from "@/lib/webhooks/captacao";
import { createLeadHandler } from "@/app/api/v1/leads/_handler";
import type { LeadDoFormulario } from "./payload";


export const ORIGEM_DO_LEAD_ADS = "meta_ads";


export const ROTULO_DO_LEAD_ADS = "Meta_ads";


export interface FonteDoLeadAds {
  id: string;
  organizationId: string;
  nome: string;
  funilId: string;
  etapaId: string;
}

export type DesfechoDoLead = "criado" | "duplicado";

export interface ResultadoDaEntrada {
  leadgenId: string;
  desfecho: DesfechoDoLead;
  leadId: string | null;
  contatoId: string | null;
}


interface ExistingCard {
  id: string;
  contactId: string | null;
}


async function cardByLeadgenId(
  admin: SupabaseClient,
  organizationId: string,
  leadgenId: string,
): Promise<ExistingCard | null> {
  const { data } = await admin
    .from("crm_leads")
    .select("id, contact_id")
    .eq("organization_id", organizationId)
    .eq("source", ORIGEM_DO_LEAD_ADS)
    .eq("external_id", leadgenId)
    .maybeSingle();
  if (!data) return null;
  return {
    id: (data as { id: string }).id,
    contactId: (data as { contact_id: string | null }).contact_id ?? null,
  };
}


async function contactOfLead(
  admin: SupabaseClient,
  organizationId: string,
  lead: LeadDoFormulario,
): Promise<{ id: string | null; criado: boolean }> {
  if (lead.telefone) {
    const found = await encontrarContatoPorTelefoneComNome(admin, organizationId, lead.telefone);
    if (found) return { id: found.id, criado: false };
  }

  if (lead.email) {
    const { data } = await admin
      .from("contacts")
      .select("id")
      .eq("organization_id", organizationId)


      // evitar.
      .eq("email_normalized", lead.email.trim().toLowerCase())
      .is("is_merged_into", null)
      .maybeSingle();
    if (data) return { id: (data as { id: string }).id, criado: false };
  }

  const { data: created, error } = await admin
    .from("contacts")
    .insert({

      organization_id: organizationId,
      name: lead.nome ?? lead.telefone ?? lead.email,


      phone_number: lead.telefone ? canonicalPhoneBR(lead.telefone) : null,
      email: lead.email,
      source: ORIGEM_DO_LEAD_ADS,
      source_metadata: {
        ad_platform: ORIGEM_DO_LEAD_ADS,
        meta_lead_ads: metadataOfLeadAds(lead),
      },
    })
    .select("id")
    .maybeSingle();

  if (!error && created) return { id: (created as { id: string }).id, criado: true };

  if (error && error.code === "23505") {


    if (lead.telefone) {
      const found = await encontrarContatoPorTelefoneComNome(admin, organizationId, lead.telefone);
      if (found) return { id: found.id, criado: false };
    }
    if (lead.email) {
      const { data: byEmail } = await admin
        .from("contacts")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("email_normalized", lead.email.trim().toLowerCase())
        .is("is_merged_into", null)
        .maybeSingle();
      if (byEmail) return { id: (byEmail as { id: string }).id, criado: false };
    }
  }



  logger.error("[lead-ads] contato do formulário não pôde ser criado", {
    organization_id: organizationId,
    leadgen_id: lead.leadgenId,
    error_code: error?.code ?? null,
    error_message: error?.message ?? "insert sem linha devolvida",
  });
  return { id: null, criado: false };
}


function metadataOfLeadAds(lead: LeadDoFormulario): Record<string, unknown> {
  return {
    leadgen_id: lead.leadgenId,
    form_id: lead.formId,
    page_id: lead.pageId,
    ad_id: lead.adId,
    campaign_id: lead.campaignId,
    created_time: lead.criadoEm,
  };
}


function titleOfCard(lead: LeadDoFormulario): string {
  if (lead.nome && lead.nome.trim() !== "") return lead.nome;


  if (lead.telefone) return lead.telefone;
  if (lead.email) return lead.email;
  return "Lead from the Meta form";
}


async function markReceiptOfSource(
  admin: SupabaseClient,
  source: FonteDoLeadAds,
): Promise<void> {
  const { error } = await admin
    .from("webhook_sources")
    .update({ last_received_at: new Date().toISOString() })
    .eq("organization_id", source.organizationId)
    .eq("id", source.id);
  if (error) {
    logger.warn("[lead-ads] último recebimento da fonte não foi carimbado", {
      organization_id: source.organizationId,
      webhook_source_id: source.id,
      error_code: error.code,
    });
  }
}


function utmOfTrace(delaySeconds: number | null | undefined): Record<string, string> | undefined {
  if (delaySeconds === null || delaySeconds === undefined) return undefined;
  return { recebido_com_atraso_segundos: String(delaySeconds) };
}


export async function entradaDoLeadDoFormulario(
  admin: SupabaseClient,
  source: FonteDoLeadAds,
  lead: LeadDoFormulario,
  requestId: string,

  trace: { atrasoSegundos?: number | null } = {},
): Promise<ResultadoDaEntrada> {
  const organizationId = source.organizationId;

  const utm = utmOfTrace(trace.atrasoSegundos);


  const existing = await cardByLeadgenId(admin, organizationId, lead.leadgenId);
  if (existing) {
    logger.info("[lead-ads] leadgen_id já entrou — reentrega ignorada", {
      organization_id: organizationId,
      leadgen_id: lead.leadgenId,
      lead_id: existing.id,
    });
    await registrarCaptacao(admin, {
      organizationId,
      webhookSourceId: source.id,
      sourceName: source.nome,
      leadId: existing.id,
      contactId: existing.contactId,
      outcome: "duplicado",
      capturedName: lead.nome,
      capturedPhone: lead.telefone,
      capturedEmail: lead.email,
      fields: lead.campos,
      requestId,
      utm,
    });
    return {
      leadgenId: lead.leadgenId,
      desfecho: "duplicado",
      leadId: existing.id,
      contatoId: existing.contactId,
    };
  }


  const contact = await contactOfLead(admin, organizationId, lead);


  const fieldsOfCard = {
    pipeline_id: source.funilId,
    stage_id: source.etapaId,
    title: titleOfCard(lead),
    contact_id: contact.id ?? undefined,
    tags: [ROTULO_DO_LEAD_ADS],
    source: ORIGEM_DO_LEAD_ADS,
    custom_fields: lead.campos,
    source_metadata: {
      webhook_source_id: source.id,
      ad_platform: ORIGEM_DO_LEAD_ADS,
      meta_lead_ads: metadataOfLeadAds(lead),
    },


    external_id: lead.leadgenId,
    webhook_source_id: source.id,
  } satisfies Parameters<typeof createLeadHandler>[2];

  let card: { id: string };
  try {
    card = (await createLeadHandler(
      admin,
      {
        organization_id: organizationId,


        actor: { type: "webhook_source", id: source.id },
        requestId,
      },
      fieldsOfCard,


      { exigirCamposDaEtapa: false, exigirPadraoDoCampo: false, manterForaDaLista: true },
    )) as { id: string };
  } catch (error) {
    const code = (error as ApiError | undefined)?.code ?? "";
    const message = error instanceof Error ? error.message : String(error);



    if (message.includes("uniq_crm_leads_org_source_external")) {
      const winner = await cardByLeadgenId(admin, organizationId, lead.leadgenId);
      if (winner) {
        await registrarCaptacao(admin, {
          organizationId,
          webhookSourceId: source.id,
          sourceName: source.nome,
          leadId: winner.id,
          contactId: winner.contactId ?? contact.id,
          outcome: "duplicado",
          capturedName: lead.nome,
          capturedPhone: lead.telefone,
          capturedEmail: lead.email,
          fields: lead.campos,
          requestId,
          utm,
        });
        return {
          leadgenId: lead.leadgenId,
          desfecho: "duplicado",
          leadId: winner.id,
          contatoId: winner.contactId ?? contact.id,
        };
      }
    }

    await registrarCaptacao(admin, {
      organizationId,
      webhookSourceId: source.id,
      sourceName: source.nome,
      contactId: contact.id,
      outcome: "recusado",


      rejectReason: motivoDaRecusaDaCriacao(error),
      capturedName: lead.nome,
      capturedPhone: lead.telefone,
      capturedEmail: lead.email,
      fields: lead.campos,
      requestId,
      utm,
    });
    logger.error("[lead-ads] o card do formulário não nasceu", {
      organization_id: organizationId,
      leadgen_id: lead.leadgenId,
      codigo: code,
      error: message.slice(0, 160),
    });
    throw error;
  }



  await registrarCaptacao(admin, {
    organizationId,
    webhookSourceId: source.id,
    sourceName: source.nome,
    leadId: card.id,
    contactId: contact.id,
    outcome: "criado",
    capturedName: lead.nome,
    capturedPhone: lead.telefone,
    capturedEmail: lead.email,
    fields: lead.campos,
    requestId,
    utm,
  });

  await markReceiptOfSource(admin, source);

  return {
    leadgenId: lead.leadgenId,
    desfecho: "criado",
    leadId: card.id,
    contatoId: contact.id,
  };
}
