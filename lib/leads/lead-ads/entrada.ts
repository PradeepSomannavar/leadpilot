/** O LEAD DO FORMULÁRIO DA META ENTRA NO FUNIL — contato, card e rastro. */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { ApiError } from "@/lib/api/types";
import { encontrarContatoPorTelefoneComNome } from "@/lib/channels/contato-por-telefone";
import { canonicalPhoneBR } from "@/lib/channels/phone-variants";
import { logger } from "@/lib/logger";
import { motivoDaRecusaDaCriacao, registrarCaptacao } from "@/lib/webhooks/captacao";
import { createLeadHandler } from "@/app/api/v1/leads/_handler";
import type { LeadDoFormulario } from "./payload";

/**
 * O `source` do contato e do card. Um valor só, num lugar só: ele é lido pelo
 * mapa de rótulos do Kanban e pela ficha do contato, e duas cópias divergiriam …
 */
export const ORIGEM_DO_LEAD_ADS = "meta_ads";

/**
 * O rótulo que o card mostra. É a MESMA string de `ROTULO_DE_ANUNCIO.meta_ads`
 * (`lib/leads/nascimento-do-lead.ts`):
 */
export const ROTULO_DO_LEAD_ADS = "Meta_ads";

/** A fonte de captação, do jeito que a rota a resolve pelo `path_token`. */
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

/** O mínimo do card que a reentrega precisa para responder sem escrever nada. */
interface CardExistente {
  id: string;
  contactId: string | null;
}

/** O card que este `leadgen_id` já identifica — a régua da idempotência. */
async function cardPeloLeadgenId(
  admin: SupabaseClient,
  organizationId: string,
  leadgenId: string,
): Promise<CardExistente | null> {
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

/** O contato desta pessoa: o que já existe, ou um novo. */
async function contatoDoLead(
  admin: SupabaseClient,
  organizationId: string,
  lead: LeadDoFormulario,
): Promise<{ id: string | null; criado: boolean }> {
  if (lead.telefone) {
    const achado = await encontrarContatoPorTelefoneComNome(admin, organizationId, lead.telefone);
    if (achado) return { id: achado.id, criado: false };
  }

  if (lead.email) {
    const { data } = await admin
      .from("contacts")
      .select("id")
      .eq("organization_id", organizationId)
      // `email_normalized` é coluna GERADA (`lower(trim(email))`) — comparar pelo
      // `email` cru erraria por caixa/espaço, que é o defeito que a coluna veio
      // evitar.
      .eq("email_normalized", lead.email.trim().toLowerCase())
      .is("is_merged_into", null)
      .maybeSingle();
    if (data) return { id: (data as { id: string }).id, criado: false };
  }

  const { data: criado, error } = await admin
    .from("contacts")
    .insert({
      // O tenant DECLARADO ONDE A LINHA NASCE (R1 da régua de service role):
      organization_id: organizationId,
      name: lead.nome ?? lead.telefone ?? lead.email,
      // A forma canônica, e não o texto do formulário: `contacts_phone_e164_format`
      // recusa qualquer coisa fora de `+\d{8,15}`, e um INSERT recusado aqui …
      phone_number: lead.telefone ? canonicalPhoneBR(lead.telefone) : null,
      email: lead.email,
      source: ORIGEM_DO_LEAD_ADS,
      source_metadata: {
        ad_platform: ORIGEM_DO_LEAD_ADS,
        meta_lead_ads: metadadosDoLeadAds(lead),
      },
    })
    .select("id")
    .maybeSingle();

  if (!error && criado) return { id: (criado as { id: string }).id, criado: true };

  if (error && error.code === "23505") {
    // Corrida (dois POSTs do mesmo lead na mesma janela) ou o e-mail já era de
    // outro contato ativo.
    if (lead.telefone) {
      const achado = await encontrarContatoPorTelefoneComNome(admin, organizationId, lead.telefone);
      if (achado) return { id: achado.id, criado: false };
    }
    if (lead.email) {
      const { data: porEmail } = await admin
        .from("contacts")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("email_normalized", lead.email.trim().toLowerCase())
        .is("is_merged_into", null)
        .maybeSingle();
      if (porEmail) return { id: (porEmail as { id: string }).id, criado: false };
    }
  }

  // Falha de CADASTRO não pode engolir o lead: o card nasce sem contato, que é
  // um estado que a tela mostra e alguém conserta — melhor que perder a pessoa …
  logger.error("[lead-ads] contato do formulário não pôde ser criado", {
    organization_id: organizationId,
    leadgen_id: lead.leadgenId,
    error_code: error?.code ?? null,
    error_message: error?.message ?? "insert sem linha devolvida",
  });
  return { id: null, criado: false };
}

/** O que identifica o FORMULÁRIO, e não a pessoa — vai em `source_metadata`. */
function metadadosDoLeadAds(lead: LeadDoFormulario): Record<string, unknown> {
  return {
    leadgen_id: lead.leadgenId,
    form_id: lead.formId,
    page_id: lead.pageId,
    ad_id: lead.adId,
    campaign_id: lead.campaignId,
    created_time: lead.criadoEm,
  };
}

/** O título do card: o nome que a pessoa escreveu, com o resto como plano B. */
function tituloDoCard(lead: LeadDoFormulario): string {
  if (lead.nome && lead.nome.trim() !== "") return lead.nome;
  // Sem nome, o card precisa dizer de ONDE veio — um quadro de anônimos iguais
  // não é operável.
  if (lead.telefone) return lead.telefone;
  if (lead.email) return lead.email;
  return "Lead from the Meta form";
}

/**
 * Registra o recebimento na fonte — é o "último recebimento" que a tela de
 * captação mostra. Falha aqui não derruba a entrada:
 */
async function marcarRecebimentoDaFonte(
  admin: SupabaseClient,
  fonte: FonteDoLeadAds,
): Promise<void> {
  const { error } = await admin
    .from("webhook_sources")
    .update({ last_received_at: new Date().toISOString() })
    .eq("organization_id", fonte.organizationId)
    .eq("id", fonte.id);
  if (error) {
    logger.warn("[lead-ads] último recebimento da fonte não foi carimbado", {
      organization_id: fonte.organizationId,
      webhook_source_id: fonte.id,
      error_code: error.code,
    });
  }
}

/** O CARIMBO DE ATRASO da linha de captação (fatia 1-bis). */
function utmDoRastro(atrasoSegundos: number | null | undefined): Record<string, string> | undefined {
  if (atrasoSegundos === null || atrasoSegundos === undefined) return undefined;
  return { recebido_com_atraso_segundos: String(atrasoSegundos) };
}

/**
 * Um lead do formulário → contato + card + histórico. Idempotente por
 * `leadgen_id`.
 */
export async function entradaDoLeadDoFormulario(
  admin: SupabaseClient,
  fonte: FonteDoLeadAds,
  lead: LeadDoFormulario,
  requestId: string,
  /** O rastro da entrega (idade do sinal), opcional: ver `utmDoRastro`. */
  rastro: { atrasoSegundos?: number | null } = {},
): Promise<ResultadoDaEntrada> {
  const organizationId = fonte.organizationId;
  /** O mesmo carimbo em TODAS as linhas desta entrada — criado, duplicado ou recusado. */
  const utm = utmDoRastro(rastro.atrasoSegundos);

  // 1 · a reentrega do provedor morre aqui, sem escrever nada.
  const existente = await cardPeloLeadgenId(admin, organizationId, lead.leadgenId);
  if (existente) {
    logger.info("[lead-ads] leadgen_id já entrou — reentrega ignorada", {
      organization_id: organizationId,
      leadgen_id: lead.leadgenId,
      lead_id: existente.id,
    });
    await registrarCaptacao(admin, {
      organizationId,
      webhookSourceId: fonte.id,
      sourceName: fonte.nome,
      leadId: existente.id,
      contactId: existente.contactId,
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
      leadId: existente.id,
      contatoId: existente.contactId,
    };
  }

  // 2 · o contato desta pessoa.
  const contato = await contatoDoLead(admin, organizationId, lead);

  // 3 · o card, pelo escritor canônico.
  const camposDoCard = {
    pipeline_id: fonte.funilId,
    stage_id: fonte.etapaId,
    title: tituloDoCard(lead),
    contact_id: contato.id ?? undefined,
    tags: [ROTULO_DO_LEAD_ADS],
    source: ORIGEM_DO_LEAD_ADS,
    custom_fields: lead.campos,
    source_metadata: {
      webhook_source_id: fonte.id,
      ad_platform: ORIGEM_DO_LEAD_ADS,
      meta_lead_ads: metadadosDoLeadAds(lead),
    },
    // O par que fecha a CORRIDA: duas entregas simultâneas passam as duas pelo
    // passo 1, e o índice único derruba o segundo INSERT (23505).
    external_id: lead.leadgenId,
    webhook_source_id: fonte.id,
  } satisfies Parameters<typeof createLeadHandler>[2];

  let card: { id: string };
  try {
    card = (await createLeadHandler(
      admin,
      {
        organization_id: organizationId,
        // O ator é a FONTE, não um usuário: quem chamou foi a Meta, por um token
        // de fonte.
        actor: { type: "webhook_source", id: fonte.id },
        requestId,
      },
      camposDoCard,
      // As três isenções da captação por formulário, com o mesmo motivo escrito
      // em `app/api/v1/webhooks/in/[token]`:
      { exigirCamposDaEtapa: false, exigirPadraoDoCampo: false, manterForaDaLista: true },
    )) as { id: string };
  } catch (erro) {
    const codigo = (erro as ApiError | undefined)?.code ?? "";
    const mensagem = erro instanceof Error ? erro.message : String(erro);

    // A corrida perdida NÃO é recusa: é a reentrega chegando junto com a
    // primeira.
    if (mensagem.includes("uniq_crm_leads_org_source_external")) {
      const vencedor = await cardPeloLeadgenId(admin, organizationId, lead.leadgenId);
      if (vencedor) {
        await registrarCaptacao(admin, {
          organizationId,
          webhookSourceId: fonte.id,
          sourceName: fonte.nome,
          leadId: vencedor.id,
          contactId: vencedor.contactId ?? contato.id,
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
          leadId: vencedor.id,
          contatoId: vencedor.contactId ?? contato.id,
        };
      }
    }

    await registrarCaptacao(admin, {
      organizationId,
      webhookSourceId: fonte.id,
      sourceName: fonte.nome,
      contactId: contato.id,
      outcome: "recusado",
      // O rótulo diz o que REALMENTE falhou (a régua de `motivoDaRecusaDaCriacao`,
      // a mesma da captação pública):
      rejectReason: motivoDaRecusaDaCriacao(erro),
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
      codigo,
      error: mensagem.slice(0, 160),
    });
    throw erro;
  }

  // 4 · o rastro durável, DEPOIS do card: a linha referencia `lead_id`, e uma
  // captura apontando para card que não existe é dado que mente.
  await registrarCaptacao(admin, {
    organizationId,
    webhookSourceId: fonte.id,
    sourceName: fonte.nome,
    leadId: card.id,
    contactId: contato.id,
    outcome: "criado",
    capturedName: lead.nome,
    capturedPhone: lead.telefone,
    capturedEmail: lead.email,
    fields: lead.campos,
    requestId,
    utm,
  });

  await marcarRecebimentoDaFonte(admin, fonte);

  return {
    leadgenId: lead.leadgenId,
    desfecho: "criado",
    leadId: card.id,
    contatoId: contato.id,
  };
}
