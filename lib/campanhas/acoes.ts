
import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { ApiErrorCode } from "@/lib/api/errors";
import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { beginServiceAtOrigin } from "@/lib/atendimento/origem";

import { baloesDaCampanha, enviarEmBaloes, pausaEntreBaloes } from "./baloes";
import { baseLegalValida, motivoParaExcluir, recusouMarketing } from "./elegibilidade";
import { ehStatusDaCampanha, podeTransitar } from "./maquina-de-estados";
import { prepararCampanha } from "./preparacao";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { camposDoDestinatario } from "./consulta-de-audiencia";
import { codigoDaPlataforma, fraseDaFalha } from "@/lib/channels/erro-da-plataforma";
import {
  camposDoNegocioUsados,
  type ConteudoDoEnvio,
  resolverValoresDaCampanha,
  textoDoModeloParaAConversa,
  variaveisDaCampanhaSchema,
} from "./modelo";
import { logger } from "@/lib/logger";
import { conferirModeloDaCampanha } from "./modelo-da-conexao";
import type { ModeloPreparado } from "./preparacao";
import { renderizar } from "./renderizador";
import { encerrarTransmissao } from "./transmissao";
import type { ModoDaMensagem, StatusDaCampanha, VelocidadeDaCampanha } from "./tipos";

export interface CampanhaCarregada {
  id: string;
  organization_id: string;
  name: string;
  status: StatusDaCampanha;

  channel_session_id: string | null;
  message_body: string | null;
  base_legal: string;
  lia_ref: string | null;
  audience_filter: unknown;
  audience_version: number;
  content_version: number;
  scheduled_at: string | null;
  intervalo_segundos: number | null;
  janela_inicio_hora: number | null;
  janela_fim_hora: number | null;
  teto_diario: number | null;
  teto_horario: number | null;
  description: string | null;

  message_mode: ModoDaMensagem;

  email_subject: string | null;
  provider_template_name: string | null;
  provider_template_language: string | null;
  provider_template_variables: unknown;

  velocidade: VelocidadeDaCampanha;

  provider_broadcast_id: string | null;

  split_messages: boolean;
}

export type Recusa = {
  ok: false;
  codigo: ApiErrorCode;
  mensagem: string;
  status: number;

  gravado?: Record<string, unknown>;
};
export type Desfecho<T = unknown> = ({ ok: true } & T) | Recusa;

const COLUMNS =
  "id, organization_id, name, status, channel_session_id, message_body, base_legal, lia_ref, " +
  "audience_filter, audience_version, content_version, scheduled_at, description, " +
  "intervalo_segundos, janela_inicio_hora, janela_fim_hora, teto_diario, teto_horario, " +
  "message_mode, email_subject, provider_template_name, provider_template_language, " +
  "provider_template_variables, velocidade, provider_broadcast_id, split_messages";

export async function carregarCampanha(
  admin: SupabaseClient,
  organizationId: string,
  campaignId: string,
): Promise<Desfecho<{ campanha: CampanhaCarregada }>> {
  const { data } = await admin
    .from("campaigns")
    .select(COLUMNS)
    .eq("organization_id", organizationId)
    .eq("id", campaignId)
    .maybeSingle();
  if (!data) {
    return {
      ok: false,
      codigo: "campanha_nao_encontrada",
      mensagem: "Campaign not found.",
      status: 404,
    };
  }
  const campaign = data as unknown as CampanhaCarregada;
  if (!ehStatusDaCampanha(campaign.status)) {
    return {
      ok: false,
      codigo: "campanha_estado_invalido",
      mensagem: `The campaign is in a state this system doesn't know ("${campaign.status}").`,
      status: 409,
    };
  }
  return { ok: true, campanha: campaign };
}

function refusalOfTransition(from: StatusDaCampanha, to: StatusDaCampanha): Recusa | null {
  const r = podeTransitar(from, to);
  return r.pode ? null : { ok: false, codigo: "campanha_estado_invalido", mensagem: r.motivo, status: 409 };
}


function missingToSend(c: CampanhaCarregada): Recusa | null {


  if (c.message_mode === "email") {
    return {
      ok: false,
      codigo: "campanha_conteudo_invalido",
      mensagem:
        "Email campaigns aren't sent yet: this delivery stores the subject, body and audience. Sending comes in the next slice.",
      status: 422,
    };
  }
  if (c.message_mode === "template") {
    if ((c.provider_template_name ?? "").trim() === "" || (c.provider_template_language ?? "").trim() === "") {
      return {
        ok: false,
        codigo: "campanha_conteudo_invalido",
        mensagem: "Choose the approved template before preparing the campaign.",
        status: 422,
      };
    }
  } else if ((c.message_body ?? "").trim() === "") {
    return {
      ok: false,
      codigo: "campanha_conteudo_invalido",
      mensagem: "Write the message before preparing the campaign.",
      status: 422,
    };
  }
  if (!baseLegalValida({ baseLegal: c.base_legal, liaRef: c.lia_ref })) {
    return {
      ok: false,
      codigo: "campanha_base_legal_invalida",
      mensagem:
        "Legitimate interest requires the assessment reference (LIA). Without it there's no way to answer anyone who asks on what basis they received the message.",
      status: 422,
    };
  }
  return null;
}


export async function modeloDaCampanha(
  admin: SupabaseClient,
  c: CampanhaCarregada,
): Promise<Desfecho<{ modelo?: ModeloPreparado }>> {
  if (c.message_mode !== "template") return { ok: true };
  const number = c.channel_session_id;
  if (number === null) {
    return {
      ok: false,
      codigo: "campanha_canal_indisponivel",
      mensagem: "A campaign with an approved template requires the official number that has the template.",
      status: 409,
    };
  }
  const variables = variaveisDaCampanhaSchema.safeParse(c.provider_template_variables ?? {});
  if (!variables.success) {
    return {
      ok: false,
      codigo: "campanha_modelo_variaveis",
      mensagem: "The template's variable map is unreadable. Choose the sources again.",
      status: 422,
    };
  }
  const conference = await conferirModeloDaCampanha(
    admin,
    {
      organizationId: c.organization_id,
      channelSessionId: number,
      name: c.provider_template_name ?? "",
      language: c.provider_template_language ?? "",
    },
    variables.data,
  );
  if (!conference.ok) {
    return { ok: false, codigo: conference.codigo, mensagem: conference.mensagem, status: 422 };
  }
  return {
    ok: true,
    modelo: { definicao: conference.definicao, contrato: conference.contrato, variaveis: variables.data },
  };
}


async function alreadySent(admin: SupabaseClient, campaignId: string): Promise<boolean> {
  const { count } = await admin
    .from("campaign_recipients")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId)
    .not("sent_at", "is", null);
  return (count ?? 0) > 0;
}

export async function prepararAcao(
  admin: SupabaseClient,
  c: CampanhaCarregada,
  now: Date,
): Promise<Desfecho<{ resumo: { total: number; elegiveis: number; excluidos: number } }>> {
  const refusal = refusalOfTransition(c.status, "preparing") ?? missingToSend(c);
  if (refusal) return refusal;
  const ofTemplate = await modeloDaCampanha(admin, c);
  if (!ofTemplate.ok) return ofTemplate;
  if (await alreadySent(admin, c.id)) {
    return {
      ok: false,
      codigo: "campanha_nao_editavel",
      mensagem: "This campaign has already sent messages; redoing the list would change what was already said.",
      status: 409,
    };
  }


  const { data: entered } = await admin
    .from("campaigns")
    .update({ status: "preparing" })
    .eq("id", c.id)
    .eq("status", "draft")
    .select("id");
  if ((entered ?? []).length === 0) {
    return {
      ok: false,
      codigo: "campanha_preparando",
      mensagem: "This campaign's preparation is already in progress.",
      status: 409,
    };
  }

  try {
    const summary = await prepararCampanha(admin, {
      campanhaId: c.id,
      organizationId: c.organization_id,
      filtro: c.audience_filter,
      corpo: c.message_body ?? "",
      contentVersion: c.content_version,
      agora: now,
      ...(ofTemplate.modelo ? { modelo: ofTemplate.modelo } : {}),
    });
    if (summary.total === 0) {
      await returnToDraft(admin, c.id, "audiencia_vazia");
      return {
        ok: false,
        codigo: "campanha_sem_audiencia",
        mensagem: "The selection didn't find any contacts. Adjust the filter.",
        status: 422,
      };
    }
    if (summary.elegiveis === 0) {
      await returnToDraft(admin, c.id, "sem_elegiveis");
      return {
        ok: false,
        codigo: "campanha_sem_elegiveis",
        mensagem:
          "The selection found contacts, but none can receive — see the reasons in the preview.",
        status: 422,
      };
    }

    const { error: errorOnComplete } = await admin
      .from("campaigns")
      .update({
        status: "ready",
        prepared_at: now.toISOString(),
        snapshot_total: summary.total,
        snapshot_eligible: summary.elegiveis,
        snapshot_excluded: summary.excluidos,
        audience_version: c.audience_version + 1,
      })
      .eq("id", c.id)
      .eq("status", "preparing");
    if (errorOnComplete) {
      await returnToDraft(admin, c.id, "erro_na_preparacao");
      return {
        ok: false,
        codigo: "internal_error",
        mensagem: `Couldn't complete the campaign's preparation: ${errorOnComplete.message}`,
        status: 500,
      };
    }

    return { ok: true, resumo: summary };
  } catch (err) {


    await returnToDraft(admin, c.id, "erro_na_preparacao");
    return {
      ok: false,
      codigo: "campanha_sem_audiencia",
      mensagem: err instanceof Error ? err.message : String(err),
      status: 422,
    };
  }
}

async function returnToDraft(admin: SupabaseClient, id: string, code: string): Promise<void> {
  await admin
    .from("campaigns")
    .update({ status: "draft", failure_code: code })
    .eq("id", id)
    .eq("status", "preparing");
}

export async function iniciarAcao(
  admin: SupabaseClient,
  c: CampanhaCarregada,
  now: Date,
): Promise<Desfecho<{ retomada: boolean }>> {
  const refusal = refusalOfTransition(c.status, "running") ?? missingToSend(c);
  if (refusal) return refusal;


  const ofTemplate = await modeloDaCampanha(admin, c);
  if (!ofTemplate.ok) return ofTemplate;

  const { count } = await admin
    .from("campaign_recipients")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", c.id)
    .eq("eligibility_status", "eligible");
  if ((count ?? 0) === 0) {
    return {
      ok: false,
      codigo: "campanha_sem_elegiveis",
      mensagem: "No eligible recipient. Prepare the campaign before starting.",
      status: 422,
    };
  }

  const resumption = c.status === "paused";
  const { data } = await admin
    .from("campaigns")
    .update({
      status: "running",
      started_at: now.toISOString(),
      paused_at: null,
      scheduled_at: null,


      failure_code: null,
      failure_detail: null,
    })
    .eq("id", c.id)
    .eq("status", c.status)
    .select("id");
  if ((data ?? []).length === 0) return conflictOfRace();
  return { ok: true, retomada: resumption };
}

export async function agendarAcao(
  admin: SupabaseClient,
  c: CampanhaCarregada,
  when: Date,
  now: Date,
): Promise<Desfecho> {
  const refusal = refusalOfTransition(c.status, "scheduled") ?? missingToSend(c);
  if (refusal) return refusal;
  if (when.getTime() <= now.getTime()) {
    return {
      ok: false,
      codigo: "campanha_agenda_invalida",
      mensagem: "Choose a date in the future — to send now, use Start.",
      status: 422,
    };
  }
  const { data } = await admin
    .from("campaigns")
    .update({ status: "scheduled", scheduled_at: when.toISOString(), paused_at: null })
    .eq("id", c.id)
    .eq("status", c.status)
    .select("id");
  if ((data ?? []).length === 0) return conflictOfRace();
  return { ok: true };
}

export async function pausarAcao(
  admin: SupabaseClient,
  c: CampanhaCarregada,
  now: Date,
): Promise<Desfecho> {
  const refusal = refusalOfTransition(c.status, "paused");
  if (refusal) return refusal;
  const { data } = await admin
    .from("campaigns")
    .update({ status: "paused", paused_at: now.toISOString() })
    .eq("id", c.id)
    .eq("status", c.status)
    .select("id");
  if ((data ?? []).length === 0) return conflictOfRace();


  return { ok: true };
}

export async function cancelarAcao(
  admin: SupabaseClient,
  c: CampanhaCarregada,
  now: Date,
): Promise<Desfecho<{ cancelados: number; reconciliado?: true }>> {


  if (c.status === "cancelled") return reconcileQueue(admin, c, now);
  const refusal = refusalOfTransition(c.status, "cancelled");
  if (refusal) return refusal;
  const { data } = await admin
    .from("campaigns")
    .update({ status: "cancelled", cancelled_at: now.toISOString() })
    .eq("id", c.id)
    .eq("status", c.status)
    .select("id");
  if ((data ?? []).length === 0) return conflictOfRace();



  const queue = await closeQueue(admin, c.id, now);


  const closedInBroadcast = await encerrarTransmissao(admin, c, now);
  if (!queue.ok) {
    return queueNotClosed({ cancelados: closedInBroadcast, fila_fechada: false });
  }
  return { ok: true, cancelados: queue.fechados + closedInBroadcast };
}


async function closeQueue(
  admin: SupabaseClient,
  campaignId: string,
  now: Date,
): Promise<{ ok: true; fechados: number } | { ok: false }> {
  const { data, error } = await admin
    .from("campaign_recipients")
    .update({ status: "cancelled", cancelled_at: now.toISOString() })
    .eq("campaign_id", campaignId)
    .in("status", ["pending", "queued"])
    .select("id");
  if (error) {
    logger.warn("[campanha] cancelada sem fechar a fila", { campanha: campaignId, codigo: error.code ?? null });
    return { ok: false };
  }
  return { ok: true, fechados: (data ?? []).length };
}


async function reconcileQueue(
  admin: SupabaseClient,
  c: CampanhaCarregada,
  now: Date,
): Promise<Desfecho<{ cancelados: number; reconciliado: true }>> {
  const queue = await closeQueue(admin, c.id, now);
  if (!queue.ok) return queueNotClosed();
  if (queue.fechados === 0) return refusalOfTransition(c.status, "cancelled") ?? conflictOfRace();
  return { ok: true, cancelados: queue.fechados, reconciliado: true };
}

function queueNotClosed(stored?: Record<string, unknown>): Recusa {
  return {
    ok: false,
    codigo: "internal_error",
    mensagem:
      "The campaign is canceled, but the queue of those who haven't received it yet couldn't be closed. Cancel again to finish.",
    status: 500,
    ...(stored ? { gravado: stored } : {}),
  };
}

export async function duplicarAcao(
  admin: SupabaseClient,
  c: CampanhaCarregada,
  authorId: string,
): Promise<Desfecho<{ id: string }>> {
  const { data, error } = await admin
    .from("campaigns")
    .insert({
      organization_id: c.organization_id,
      name: `${c.name} (cópia)`.slice(0, 160),
      description: c.description,
      channel_session_id: c.channel_session_id,
      message_body: c.message_body,
      message_mode: c.message_mode,
      email_subject: c.email_subject,
      provider_template_name: c.provider_template_name,
      provider_template_language: c.provider_template_language,
      provider_template_variables: c.provider_template_variables ?? {},
      base_legal: c.base_legal,
      lia_ref: c.lia_ref,
      audience_filter: c.audience_filter,
      intervalo_segundos: c.intervalo_segundos,
      janela_inicio_hora: c.janela_inicio_hora,
      janela_fim_hora: c.janela_fim_hora,
      teto_diario: c.teto_diario,
      teto_horario: c.teto_horario,
      velocidade: c.velocidade,
      split_messages: c.split_messages,
      created_by: authorId,



    })
    .select("id")
    .single();
  if (error || !data) {
    return {
      ok: false,
      codigo: "campanha_estado_invalido",
      mensagem: error?.message ?? "Couldn't duplicate the campaign.",
      status: 422,
    };
  }
  return { ok: true, id: (data as { id: string }).id };
}


export async function testarAcao(
  admin: SupabaseClient,
  c: CampanhaCarregada,
  contactId: string,
  now: Date,
  timezone: string,
): Promise<Desfecho<{ status: string }>> {
  const refusal = missingToSend(c);
  if (refusal) return refusal;

  const { data: contact } = await admin
    .from("contacts")
    .select("id, name, display_name, phone_number, is_blocked, is_personal, is_anonymized, consent")
    .eq("organization_id", c.organization_id)
    .eq("id", contactId)
    .maybeSingle();
  if (!contact) {
    return {
      ok: false,
      codigo: "campanha_nao_encontrada",
      mensagem: "Test contact not found in this organization.",
      status: 404,
    };
  }
  const row = contact as {
    id: string;
    name: string | null;
    display_name: string | null;
    phone_number: string | null;
    is_blocked: boolean;
    is_personal: boolean;
    is_anonymized: boolean;
    consent: unknown;
  };



  const reason = motivoParaExcluir({
    contactId: row.id,
    telefone: row.phone_number,
    bloqueado: row.is_blocked,
    pessoal: row.is_personal === true,
    anonimizado: row.is_anonymized,
    recusouMarketing: recusouMarketing(row.consent),
  });
  if (reason) {
    return {
      ok: false,
      codigo: "campanha_conteudo_invalido",
      mensagem: `This contact can't receive: ${reason}.`,
      status: 422,
    };
  }

  const ofTemplate = await modeloDaCampanha(admin, c);
  if (!ofTemplate.ok) return ofTemplate;
  const template = ofTemplate.modelo;



  const fields = await camposDoDestinatario(admin, {
    organizationId: c.organization_id,
    contactId: row.id,
    corpo: template ? "" : (c.message_body ?? ""),
    lerCamposDoNegocio: template ? camposDoNegocioUsados(template.variaveis).length > 0 : false,
  });

  let content: ConteudoDoEnvio;
  if (template) {

    const r = resolverValoresDaCampanha(template.contrato, template.variaveis, {
      nomeDoContato: nomeDoContato(row),
      camposDoNegocio: (fields.lead ?? {}) as Record<string, unknown>,
    });
    if (!r.ok) {
      return {
        ok: false,
        codigo: "campanha_conteudo_invalido",
        mensagem: `This contact doesn't fill in the template (${r.problemas.join("; ")}) — choose another one for the test.`,
        status: 422,
      };
    }
    content = {
      type: "template",
      template_name: template.definicao.name,
      template_language: template.definicao.language,
      template_values: r.values,
      body: textoDoModeloParaAConversa(template.definicao, r.values),
    };
  } else {
    const render = renderizar(
      c.message_body ?? "",
      { nome: nomeDoContato(row), ...fields },
      { agora: now, fuso: timezone },
    );
    if (render.faltando.length > 0) {
      return {
        ok: false,
        codigo: "campanha_conteudo_invalido",
        mensagem: `${render.faltando.join(", ")} is missing from this contact's profile — choose another one for the test.`,
        status: 422,
      };
    }
    content = { type: "text", body: render.texto };
  }

  const numberOfTest = c.channel_session_id;
  if (numberOfTest === null) {
    return {
      ok: false,
      codigo: "campanha_conteudo_invalido",
      mensagem: "An email campaign has no test send: email dispatch is the next slice.",
      status: 422,
    };
  }
  const boundary = await beginServiceAtOrigin(admin, c.organization_id, row.id, numberOfTest);


  const bubbles = content.type === "text" ? baloesDaCampanha(content.body, c.split_messages === true) : [content.body];
  const { desfecho: message } = await enviarEmBaloes(bubbles, {
    enviar: (text) =>
      sendMessageHandler(
        admin,
        {
          organization_id: c.organization_id,
          serviceBoundary: boundary,
          proactiveContext: { organizationId: c.organization_id, contactId: row.id },
          actor: { type: "webhook_source", id: `campaign-test:${c.id}` },
          requestId: `campaign-test:${c.id}:${randomUUID()}`,
        } as Parameters<typeof sendMessageHandler>[1],
        {
          conversation_id: boundary.conversation_id,
          ...content,
          ...(content.type === "text" ? { body: text } : {}),
          metadata: { source: "campaign_test", campaign_id: c.id },
        } as Parameters<typeof sendMessageHandler>[2],
      ),
    esperar: () => new Promise((ok) => setTimeout(ok, pausaEntreBaloes(PACING_DEFAULTS))),
  });

  const status = (message as { status?: string }).status ?? "desconhecido";
  if (status === "failed") {


    const m = message as { error_code?: string | null; error_message?: string | null };
    const sentence = fraseDaFalha(codigoDaPlataforma(m.error_code, m.error_message), m.error_message);
    return {
      ok: false,
      codigo: "campanha_canal_indisponivel",
      mensagem: sentence
        ? `The test send failed: ${sentence}`
        : "The test send failed on the channel. Check the connection before starting the campaign.",
      status: 409,
    };
  }
  return { ok: true, status };
}

function conflictOfRace(): Recusa {
  return {
    ok: false,
    codigo: "campanha_estado_invalido",
    mensagem: "The campaign's status changed while this action was being processed. Reload the screen.",
    status: 409,
  };
}
