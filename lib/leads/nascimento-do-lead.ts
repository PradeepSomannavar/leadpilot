
import type { SupabaseClient } from "@supabase/supabase-js";
import { marcaDaOrigem, origemDeCampanhaDaConversa } from "@/lib/campanhas/origem-do-lead";
import { entradaDoInboxDeclarada } from "@/lib/leads/entrada-do-inbox";

import { logger } from "@/lib/logger";
import { ORIGEM_DO_WHATSAPP } from "@/lib/channels/origem-do-negocio";

import { lerRegrasDeCliente } from "@/lib/contacts/regras-de-cliente";
import { ehContatoInterno, lerTagsInternas } from "@/lib/contacts/tags-internas";
import { ehContatoDaEquipe, lerTagsDaEquipe } from "@/lib/contacts/tags-da-equipe";
import { campanhaDeProspeccaoDaConversa, recusaSemInteresseRecente } from "@/lib/lgpd/sem-interesse";
import {
  ehIdentificadorTecnico,
  rotuloDoContato,
  SEM_NOME,
} from "@/lib/contacts/rotulo-do-contato";

import { decidirPelaVenda, lerVendaAnterior } from "./cliente-pela-venda";
import { reabrirPerdidoRecente } from "./reabrir-perdido";
import { emitLeadActivity } from "./activity-emitter";
import { removerProvaMetaLeadSubmitted } from "./prova-meta-lead-submitted";
import { metadadosDaAtribuicao, type AtribuicaoDeAnuncio } from "./atribuicao-de-anuncio";


const LABEL_OF_AD: Record<string, string> = {
  meta_ads: "Meta_ads",
  google_ads: "Google_ads",


  site: "Website",
};


export interface OrigemDoNascimento {

  rotulo: string;

  source: string;

  motivo: string;
}



const ORIGEM_PADRAO: OrigemDoNascimento = ORIGEM_DO_WHATSAPP;


export type MotivoSemLead =
  | "ja_existe"
  | "contato_bloqueado" // pediu para sair; criar oportunidade seria desrespeito registrado
  | "contato_pessoal"
  | "contato_interno"
  | "contato_da_equipe"
  | "sem_interesse_na_prospeccao"
  | "sem_funil_de_entrada"
  | "sem_etapa"
  | "pos_venda"


  | "reaberto"
  | "erro";

export type NascimentoDoLead =
  | { criado: true; leadId: string; pipelineId: string; stageId: string }

  | { criado: false; motivo: MotivoSemLead; detalhe?: string; leadId?: string };

export interface DadosDoNascimento {
  organizationId: string;
  contactId: string;

  conversationId: string;

  messageId?: string | null;

  nomeDoContato: string | null;

  origem?: OrigemDoNascimento;

  atribuicaoDaMensagem?: AtribuicaoDeAnuncio;
}


async function firstStage(
  db: SupabaseClient,
  organizationId: string,
  pipelineId: string,
): Promise<string | null> {
  const { data: stage } = await db
    .from("crm_stages")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("pipeline_id", pipelineId)
    .eq("is_archived", false)
    .eq("is_won", false)
    .eq("is_lost", false)
    .order("position", { ascending: true })
    .limit(1)
    .maybeSingle();

  return (stage?.id as string | undefined) ?? null;
}


export function stageDeEntradaDeclarado(settings: unknown): string | null {
  const read = entradaDoInboxDeclarada(settings);

  return read.ativa ? read.stage_id : null;
}


async function stageOfEntry(
  db: SupabaseClient,
  organizationId: string,
  pipelineId: string,
  settings: unknown,
): Promise<string | null> {
  const declared = stageDeEntradaDeclarado(settings);
  if (declared) {
    const { data: stage } = await db
      .from("crm_stages")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("pipeline_id", pipelineId)
      .eq("id", declared)
      .eq("is_archived", false)
      .eq("is_won", false)
      .eq("is_lost", false)
      .maybeSingle();
    if (stage?.id) return stage.id as string;


    logger.warn("[nascimento-do-lead] etapa de entrada do Inbox não vale mais", {
      organizationId,
      pipelineId,
      stage_id_declarado: declared,
    });
  }
  return firstStage(db, organizationId, pipelineId);
}


export async function funilDeEntrada(
  db: SupabaseClient,
  organizationId: string,

  isCustomer = false,
): Promise<{ pipelineId: string; stageId: string } | { erro: MotivoSemLead }> {
  if (isCustomer) {
    const { data: pipelineOfCustomers } = await db
      .from("crm_pipelines")
      .select("id, settings")
      .eq("organization_id", organizationId)
      .eq("is_client_pipeline", true)
      .eq("is_archived", false)
      .maybeSingle();

    if (pipelineOfCustomers) {
      const stageId = await stageOfEntry(
        db,
        organizationId,
        pipelineOfCustomers.id as string,
        (pipelineOfCustomers as { settings?: unknown }).settings,
      );
      if (stageId) return { pipelineId: pipelineOfCustomers.id as string, stageId };
    }
  }

  const { data: pipeline } = await db
    .from("crm_pipelines")
    .select("id, settings")
    .eq("organization_id", organizationId)
    .eq("is_default", true)
    .eq("is_archived", false)
    .maybeSingle();

  if (!pipeline) return { erro: "sem_funil_de_entrada" };

  const stageId = await stageOfEntry(
    db,
    organizationId,
    pipeline.id as string,
    (pipeline as { settings?: unknown }).settings,
  );
  if (!stageId) return { erro: "sem_etapa" };
  return { pipelineId: pipeline.id as string, stageId };
}


async function destinationOfCampaign(
  db: SupabaseClient,
  organizationId: string,
  pipelineId: string,
  stageId: string | null,
): Promise<{ pipelineId: string; stageId: string } | { erro: MotivoSemLead }> {
  if (stageId) return { pipelineId, stageId };
  const { data: stage } = await db
    .from("crm_stages")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("pipeline_id", pipelineId)
    .eq("is_archived", false)
    .eq("is_won", false)
    .eq("is_lost", false)
    .order("position", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!stage) return { erro: "sem_etapa" };
  return { pipelineId, stageId: (stage as { id: string }).id };
}


export async function garantirLeadDaConversa(
  db: SupabaseClient,
  data: DadosDoNascimento,
): Promise<NascimentoDoLead> {
  const { organizationId, contactId, conversationId } = data;
  const source = data.origem ?? ORIGEM_PADRAO;

  // 1 · quem pediu para sair não vira oportunidade. O gate de envio já respeita
  // o opt-out;
  const { data: contact } = await db
    .from("contacts")



    .select(
      "is_blocked,is_personal,display_name,name,phone_number,source,source_metadata,first_service_at,tags,consent",
    )
    .eq("organization_id", organizationId)
    .eq("id", contactId)
    .maybeSingle();

  if (contact?.is_blocked === true) return { criado: false, motivo: "contato_bloqueado" };
  if ((contact as { is_personal?: boolean } | null)?.is_personal === true)
    return { criado: false, motivo: "contato_pessoal" };



  const tagsOfContact = (contact as { tags?: string[] } | null)?.tags ?? [];
  if (tagsOfContact.length > 0) {
    const tagsInternal = await lerTagsInternas(db, organizationId);
    if (ehContatoInterno(tagsOfContact, tagsInternal))
      return { criado: false, motivo: "contato_interno" };


    const tagsOfTeam = await lerTagsDaEquipe(db, organizationId);
    if (ehContatoDaEquipe(tagsOfContact, tagsOfTeam))
      return { criado: false, motivo: "contato_da_equipe" };
  }



  if (recusaSemInteresseRecente((contact as { consent?: unknown } | null)?.consent, Date.now())) {
    const { data: conversation } = await db
      .from("conversations")
      .select("metadata")
      .eq("organization_id", organizationId)
      .eq("id", conversationId)
      .maybeSingle();
    if (campanhaDeProspeccaoDaConversa((conversation as { metadata?: unknown } | null)?.metadata))
      return { criado: false, motivo: "sem_interesse_na_prospeccao" };
  }


  const { data: existing } = await db
    .from("crm_leads")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .eq("status", "open")
    .limit(1)
    .maybeSingle();

  if (existing) return { criado: false, motivo: "ja_existe" };


  const rules = await lerRegrasDeCliente(db, organizationId);
  const sale = rules.pelaVenda ? await lerVendaAnterior(db, organizationId, contactId) : null;
  const bySale = decidirPelaVenda({
    pelaVenda: rules.pelaVenda,
    posVendaDias: rules.posVendaDias,
    venda: sale,
  });



  if (bySale.posVenda) {
    logger.info("[nascimento-do-lead] pós-venda: a conversa não abre negócio", {
      organization_id: organizationId,
      contact_id: contactId,
      conversation_id: conversationId,
      venda_anterior_id: sale?.leadId,
      dias_desde_a_venda: bySale.diasDesdeAVenda,
      pos_venda_dias: rules.posVendaDias,
    });
    return { criado: false, motivo: "pos_venda", detalhe: bySale.motivo ?? undefined };
  }

  const isCustomer = (contact?.first_service_at != null && rules.pelaAgenda) || bySale.cliente;

  const sourceOfCampaign = await origemDeCampanhaDaConversa(db, organizationId, conversationId);
  const destination = sourceOfCampaign?.pipelineId
    ? await destinationOfCampaign(
        db,
        organizationId,
        sourceOfCampaign.pipelineId,
        sourceOfCampaign.stageId,
      )
    : await funilDeEntrada(db, organizationId, isCustomer);
  if ("erro" in destination) return { criado: false, motivo: destination.erro };


  const reopened = await reabrirPerdidoRecente(db, {
    organizationId,
    contactId,
    conversationId,
    pipelineId: destination.pipelineId,
    stageIdDeEntrada: destination.stageId,
  });
  if (reopened) {
    logger.info("[nascimento-do-lead] negócio perdido reaberto — a conversa é a mesma demanda", {
      organization_id: organizationId,
      contact_id: contactId,
      conversation_id: conversationId,
      lead_id: reopened.leadId,
      pipeline_id: destination.pipelineId,
      stage_id: reopened.stageId,
      perdido_em: reopened.perdidoEm,
      janela_dias: reopened.dias,
    });
    return {
      criado: false,
      motivo: "reaberto",
      detalhe: `janela de ${reopened.dias} dias`,
      leadId: reopened.leadId,
    };
  }

  const ofRegistration = rotuloDoContato(contact);
  const ofPayload = (data.nomeDoContato ?? "").trim();
  const title =
    ofRegistration !== SEM_NOME
      ? ofRegistration
      : ofPayload !== "" && !ehIdentificadorTecnico(ofPayload)
        ? ofPayload
        :

          `New contact via ${source.rotulo}`;



  const sourceOfSource = data.atribuicaoDaMensagem?.plataforma ?? contact?.source;
  const metadataOfSource = data.atribuicaoDaMensagem
    ? metadadosDaAtribuicao(data.atribuicaoDaMensagem)
    : (contact?.source_metadata ?? {});
  const labelOfAd = sourceOfSource ? LABEL_OF_AD[sourceOfSource] : undefined;



  const brand = sourceOfCampaign ? marcaDaOrigem(sourceOfCampaign) : null;


  const { data: newId, error } = await db.rpc(
    data.messageId ? "fn_nascer_lead_da_mensagem" : "fn_nascer_lead_da_conversa",
    {
      p_org: organizationId,
      p_contact: contactId,
      p_pipeline: destination.pipelineId,
      p_stage: destination.stageId,
      p_title: title,

      p_source: brand ? brand.source : labelOfAd ? sourceOfSource : source.source,
      p_source_metadata: removerProvaMetaLeadSubmitted(
        brand ? brand.source_metadata : labelOfAd ? metadataOfSource : {},
      ),


      p_tags: labelOfAd ? [labelOfAd] : [],
      ...(data.messageId ? { p_message: data.messageId, p_conversation: conversationId } : {}),
    } as never,
  );

  if (error) {
    return { criado: false, motivo: "erro", detalhe: error.message.slice(0, 120) };
  }


  if (!newId) {
    return { criado: false, motivo: "ja_existe" };
  }
  const lead = { id: newId as string };


  const record = await emitLeadActivity(db, {
    organizationId,
    leadId: lead.id as string,
    contactId,
    type: "lead_created",


    sourceModule: "canal.ingest",
    sourceId: conversationId,


    actor: { type: "webhook_source", id: "canal-inbound" },


    reason:
      bySale.cliente && bySale.motivo
        ? bySale.motivo
        : isCustomer
          ? "a known customer wrote again"
          : source.motivo,
    payload: {
      conversation_id: conversationId,
      cliente: isCustomer,


      ...(bySale.cliente && sale ? { venda_anterior_id: sale.leadId } : {}),
    },
  });
  if (!record.ok) {


    logger.warn("nascimento-do-lead: atividade não registrada", {
      organization_id: organizationId,
      lead_id: lead.id as string,
      error: record.error?.slice(0, 120),
    });
  }


  if (!data.messageId) {
    const { error: errorEvent } = await db.rpc("emit_event", {
      p_event_type: "lead.created",
      p_entity_kind: "crm_lead",
      p_entity_id: lead.id,
      p_payload: {
        pipeline_id: destination.pipelineId,
        stage_id: destination.stageId,
        conversation_id: conversationId,
      },
      p_metadata: { source: "nascimento-da-conversa" },
      p_organization_id: organizationId,
    });
    if (errorEvent) {
      logger.warn("nascimento-do-lead: evento lead.created não emitido", {
        organization_id: organizationId,
        lead_id: lead.id as string,
        error: errorEvent.message.slice(0, 120),
      });
    }
  }

  return {
    criado: true,
    leadId: lead.id as string,
    pipelineId: destination.pipelineId,
    stageId: destination.stageId,
  };
}
