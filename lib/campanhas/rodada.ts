
import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { decidePacing } from "@/lib/agent-engine/pacing/engine";
import { loadChannelKnobs, loadPacingState, recordSend } from "@/lib/agent-engine/pacing/store";
import { beginServiceAtOrigin } from "@/lib/atendimento/origem";
import { canalTemRiscoDeBanimento } from "@/lib/channels/capabilities";
import {
  codigoDaPlataforma,
  ehLimiteDeVelocidade,
  falhaDoEnvioInteiro,
  fraseDaFalha,
} from "@/lib/channels/erro-da-plataforma";
import { logger } from "@/lib/logger";
import { OrgNaoOperanteError, STATUS_OPERANTE, ehOperante, statusDaOrgEmbutida } from "@/lib/organizacao/operante";

import { baloesDaCampanha, enviarEmBaloes, pausaEntreBaloes } from "./baloes";
import { motivoParaExcluir, recusouMarketing, statusDaSaida } from "./elegibilidade";
import { estadoDeEnvio } from "./estado-de-envio";
import { hashDoEndereco } from "./exclusoes";
import type { ConteudoDoEnvio } from "./modelo";
import { renderizar } from "./renderizador";
import { RAJADA, rodarEmRajada } from "./rajada";
import { rodarCampanhaEmTransmissao } from "./transmissao";
import { escolherNumero, poolDaCampanha, type NumeroDisponivel } from "./rodizio";
import { podeMandarAgora, proximaTentativa, type RitmoDaCampanha } from "./ritmo";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { TEXTO_DA_EXCLUSAO } from "./tipos";

export interface ResultadoDaRodada {

  enviadas: number;

  pulados: number;

  concluidas: number;

  promovidas: number;
  detalhe: string;
}

const EMPTY: ResultadoDaRodada = {
  enviadas: 0,
  pulados: 0,
  concluidas: 0,
  promovidas: 0,
  detalhe: "nada_a_fazer",
};


export const NUMEROS_POR_RODADA = 10;


export const CAMPANHAS_POR_PAGINA = NUMEROS_POR_RODADA * 3;


export const PAGINAS_POR_RODADA = 10;


const CURSOR_CONSUMER = "campanha:rodada";

const INITIAL_CURSOR = "1970-01-01T00:00:00.000Z";
const INITIAL_ID = "00000000-0000-0000-0000-000000000000";

interface ScanCursor {
  startedAt: string;
  id: string;
}


const PROMOTED_PER_RUN = 100;

interface CampaignRow {
  id: string;
  organization_id: string;

  channel_session_id: string;
  name: string;
  message_body: string | null;
  content_version: number;
  intervalo_segundos: number | null;
  janela_inicio_hora: number | null;
  janela_fim_hora: number | null;
  teto_diario: number | null;
  teto_horario: number | null;

  message_mode: string;
  provider_template_name: string | null;
  provider_template_language: string | null;

  velocidade: string;

  provider_template_variables: unknown;
  provider_broadcast_id: string | null;

  split_messages: boolean;
  started_at: string | null;
  paused_at: string | null;
}

const CAMPAIGN_COLUMNS =
  "id, organization_id, channel_session_id, name, message_body, content_version, " +
  "intervalo_segundos, janela_inicio_hora, janela_fim_hora, teto_diario, teto_horario, " +
  "message_mode, provider_template_name, provider_template_language, velocidade, started_at, paused_at, " +
  "provider_template_variables, provider_broadcast_id, split_messages";


const CAMPAIGN_COLUMNS_WITH_EMBED = `${CAMPAIGN_COLUMNS}, organizations:organization_id!inner(status)`;


async function readCursorOfScan(admin: SupabaseClient): Promise<ScanCursor | null> {
  const { data, error } = await admin
    .from("watchdog_cursors")
    .select("last_created_at, last_event_id")
    .eq("consumer", CURSOR_CONSUMER)
    .maybeSingle();
  if (error) {
    logger.warn("[campanha] cursor da varredura não pôde ser lido; varrendo desde a mais antiga", {
      motivo: error.message,
    });
    return null;
  }
  const row = data as { last_created_at?: string | null; last_event_id?: string | null } | null;
  if (!row?.last_created_at || !row.last_event_id) return null;


  if (new Date(row.last_created_at).getTime() <= 0) return null;
  return { startedAt: row.last_created_at, id: row.last_event_id };
}


async function storeCursorOfScan(
  admin: SupabaseClient,
  cursor: ScanCursor | null,
): Promise<void> {
  const { error } = await admin.from("watchdog_cursors").upsert(
    {
      consumer: CURSOR_CONSUMER,
      last_created_at: cursor?.startedAt ?? INITIAL_CURSOR,
      last_event_id: cursor?.id ?? INITIAL_ID,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "consumer" },
  );
  if (error) {
    logger.warn("[campanha] cursor da varredura não pôde ser gravado; o próximo tique recomeça do início", {
      motivo: error.message,
    });
  }
}

export async function rodarUmaRodadaDeCampanha(
  admin: SupabaseClient,
  now: Date = new Date(),
): Promise<ResultadoDaRodada> {


  const promoted = await promoteScheduled(admin, now);



  const busyPrimaries = new Set<string>();
  const numbersThatSpoke = new Set<string>();
  const total: ResultadoDaRodada = { ...EMPTY, promovidas: promoted, detalhe: "" };
  const details: string[] = [];

  const cursorRead = await readCursorOfScan(admin);
  let cursor: ScanCursor | null = cursorRead;
  let pages = 0;
  let lastFullPage = false;

  while (pages < PAGINAS_POR_RODADA) {
    let query = admin
      .from("campaigns")
      .select(CAMPAIGN_COLUMNS_WITH_EMBED)
      .eq("status", "running")
      .eq("organizations.status", STATUS_OPERANTE)
      .order("started_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(CAMPANHAS_POR_PAGINA);
    if (cursor) {
      query = query.or(
        `started_at.gt.${cursor.startedAt},and(started_at.eq.${cursor.startedAt},id.gt.${cursor.id})`,
      );
    }
    const { data: campaigns, error: failureOfSearch } = await query;
    if (failureOfSearch) {

      logger.warn("[campanha] busca das campanhas em andamento falhou", { motivo: failureOfSearch.message });
      return { ...EMPTY, promovidas: promoted, detalhe: "busca_falhou" };
    }


    const rows = (campaigns ?? []) as unknown as Array<
      CampaignRow & { organizations?: { status?: string | null } | Array<{ status?: string | null }> | null }
    >;
    if (rows.length === 0) {


      lastFullPage = false;
      break;
    }
    pages += 1;
    lastFullPage = rows.length === CAMPANHAS_POR_PAGINA;
    const lastOfRow = rows[rows.length - 1];
    cursor = lastOfRow?.started_at ? { startedAt: lastOfRow.started_at, id: lastOfRow.id } : null;



    const running = rows.filter((campaign) => ehOperante(statusDaOrgEmbutida(campaign.organizations)));

    for (const campaign of running) {


      if (busyPrimaries.has(campaign.channel_session_id)) continue;

      if (busyPrimaries.size >= NUMEROS_POR_RODADA) break;

      try {
        const r = broadcasting(campaign)
          ? await rodarCampanhaEmTransmissao(admin, campaign, now)
          : burstMode(campaign)
            ? await runCampaignAtBurst(admin, campaign, numbersThatSpoke)
            : await runOneCampaign(admin, campaign, now, numbersThatSpoke);
        total.enviadas += r.enviadas;
        total.pulados += r.pulados;
        total.concluidas += r.concluidas;
        details.push(`${campaign.id.slice(0, 8)}:${r.detalhe}`);
        if (ocupaONumero(r)) busyPrimaries.add(campaign.channel_session_id);


        for (const number of numbersUsedInSpeech(r)) numbersThatSpoke.add(number);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        logger.warn("[campanha] rodada falhou", { campanha: campaign.id, motivo: reason });
        details.push(`${campaign.id.slice(0, 8)}:erro`);
        busyPrimaries.add(campaign.channel_session_id);
      }
    }

    if (busyPrimaries.size >= NUMEROS_POR_RODADA) break;


    if (!cursor) break;
  }

  const stoppedInBudget =
    pages >= PAGINAS_POR_RODADA && lastFullPage && busyPrimaries.size < NUMEROS_POR_RODADA;

  if (stoppedInBudget) {


    logger.warn("[campanha] varredura parou no orçamento de páginas", { paginas: pages, campanhas: details.length });
    details.push("varredura:orcamento");
  }



  const nextCursor = stoppedInBudget && cursor ? cursor : null;
  if (nextCursor?.startedAt !== cursorRead?.startedAt || nextCursor?.id !== cursorRead?.id) {
    await storeCursorOfScan(admin, nextCursor);
  }

  total.detalhe = details.join(" ") || (promoted > 0 ? "promovidas" : "nada_a_fazer");
  return total;
}


async function promoteScheduled(
  admin: SupabaseClient,
  now: Date,
): Promise<number> {
  const { data: expired, error: failureOfChoice } = await admin
    .from("campaigns")
    .select("id, organizations:organization_id!inner(status)")
    .eq("status", "scheduled")
    .lte("scheduled_at", now.toISOString())
    .eq("organizations.status", STATUS_OPERANTE)
    .order("scheduled_at", { ascending: true })
    .limit(PROMOTED_PER_RUN);
  if (failureOfChoice) {
    logger.warn("[campanha] promoção de agendadas falhou", { motivo: failureOfChoice.message });
    return 0;
  }
  const ids = ((expired ?? []) as Array<{ id: string }>).map((c) => c.id);
  if (ids.length === 0) return 0;
  const { data, error } = await admin
    .from("campaigns")
    .update({ status: "running", started_at: now.toISOString() })
    .in("id", ids)
    .eq("status", "scheduled")
    .select("id");
  if (error) {
    logger.warn("[campanha] promoção de agendadas falhou", { motivo: error.message });
    return 0;
  }
  return (data ?? []).length;
}

interface RecipientRow {
  id: string;
  contact_id: string;
  recipient_address: string | null;
  rendered_body: string | null;

  variables: unknown;
  contacts: {
    id: string;
    name: string | null;
    display_name: string | null;
    phone_number: string | null;
    is_blocked: boolean;
    is_personal: boolean;
    is_anonymized: boolean;
    consent: unknown;
  } | null;
}


export function ocupaONumero(r: { concluidas: number; detalhe: string }): boolean {
  if (r.concluidas > 0) return false;
  if (r.detalhe.startsWith("ritmo:")) return false;
  if (r.detalhe === "aguardando" || r.detalhe === "ja_concluida") return false;
  return true;
}


function numbersUsedInSpeech(r: { detalhe: string; numero?: string; numeros?: readonly string[] }): readonly string[] {
  return r.numeros ?? (r.numero ? [r.numero] : []);
}


async function pendingOfCampaign(
  admin: SupabaseClient,
  campaignId: string,
  now: Date,
  howMany: number,
): Promise<RecipientRow[]> {
  const { data } = await admin
    .from("campaign_recipients")
    .select(
      "id, contact_id, recipient_address, rendered_body, variables, " +
        "contacts(id, name, display_name, phone_number, is_blocked, is_personal, is_anonymized, consent)",
    )
    .eq("campaign_id", campaignId)
    .eq("status", "pending")
    .or(`next_attempt_at.is.null,next_attempt_at.lte.${now.toISOString()}`)
    .order("created_at", { ascending: true })
    .limit(howMany);
  return (data ?? []) as unknown as RecipientRow[];
}


function burstMode(campaign: CampaignRow): boolean {
  return campaign.velocidade === "rapida" && campaign.message_mode === "template";
}


function broadcasting(campaign: CampaignRow): boolean {
  return campaign.velocidade === "transmissao" && campaign.message_mode === "template";
}


async function runCampaignAtBurst(
  admin: SupabaseClient,
  campaign: CampaignRow,
  numbersAlreadyUsed: ReadonlySet<string>,
): Promise<{ enviadas: number; pulados: number; concluidas: number; detalhe: string; numeros: string[] }> {
  return rodarEmRajada<RecipientRow>(
    {
      buscarLote: (howMany) => pendingOfCampaign(admin, campaign.id, new Date(), howMany),
      enviarUm: (target) => runOneCampaign(admin, campaign, new Date(), numbersAlreadyUsed, target),
      aindaEmAndamento: async () => {
        const { data } = await admin.from("campaigns").select("status").eq("id", campaign.id).maybeSingle();
        return (data as { status?: string } | null)?.status === "running";
      },
      concluirSeAcabou: () => runOneCampaign(admin, campaign, new Date(), numbersAlreadyUsed),
      agora: () => Date.now(),
      esperar: (ms) => new Promise((ok) => setTimeout(ok, ms)),
    },
    RAJADA,
  );
}

async function runOneCampaign(
  admin: SupabaseClient,
  campaign: CampaignRow,
  now: Date,
  numbersAlreadyUsed: ReadonlySet<string>,

  chosen?: RecipientRow,
): Promise<{ enviadas: number; pulados: number; concluidas: number; detalhe: string; numero?: string }> {


  if (campaign.message_mode === "template") {
    const stop = await falhaQueParaACampanha(admin, campaign);
    if (stop) {
      await pauseByFailure(admin, campaign.id, stop, now);
      return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: `pausada:${stop.codigo}` };
    }
  }

  const target = chosen ?? (await pendingOfCampaign(admin, campaign.id, now, 1))[0];

  if (!target) {


    const { count } = await admin
      .from("campaign_recipients")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", campaign.id)
      .in("status", ["pending", "queued", "sending"]);
    if ((count ?? 0) > 0) return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "aguardando" };

    const { data } = await admin
      .from("campaigns")
      .update({ status: "completed", completed_at: now.toISOString() })
      .eq("id", campaign.id)
      .eq("status", "running")
      .select("id");
    return {
      enviadas: 0,
      pulados: 0,
      concluidas: (data ?? []).length,
      detalhe: (data ?? []).length > 0 ? "concluida" : "ja_concluida",
    };
  }



  const contact = target.contacts;
  const reason = motivoParaExcluir({
    contactId: target.contact_id,
    telefone: contact?.phone_number ?? target.recipient_address,
    bloqueado: !!contact?.is_blocked,
    pessoal: !!contact?.is_personal,
    anonimizado: !!contact?.is_anonymized,
    recusouMarketing: recusouMarketing(contact?.consent),
  });
  if (reason) {
    await admin
      .from("campaign_recipients")
      .update({
        status: statusDaSaida(reason),
        eligibility_status: "excluded",
        exclusion_reason: reason,
        opted_out_at: reason === "opt_out" ? now.toISOString() : null,
      })
      .eq("id", target.id)
      .eq("status", "pending");
    return { enviadas: 0, pulados: 1, concluidas: 0, detalhe: `pulado:${reason}` };
  }



  const addressCurrent = (contact?.phone_number ?? target.recipient_address ?? "").trim();
  if (addressCurrent !== "") {
    const { data: suppressed } = await admin
      .from("campaign_suppressions")
      .select("id")
      .eq("organization_id", campaign.organization_id)
      .eq("recipient_address_hash", hashDoEndereco(addressCurrent))
      .maybeSingle();
    if (suppressed) {
      await admin
        .from("campaign_recipients")
        .update({
          status: "skipped",
          eligibility_status: "excluded",
          exclusion_reason: "suprimido",
        })
        .eq("id", target.id)
        .eq("status", "pending");
      return { enviadas: 0, pulados: 1, concluidas: 0, detalhe: "pulado:suprimido" };
    }
  }



  const pool = getRequestPool();
  const pacing: RitmoDaCampanha = {


    intervaloSegundos: burstMode(campaign) ? null : campaign.intervalo_segundos,
    janelaInicioHora: campaign.janela_inicio_hora,
    janelaFimHora: campaign.janela_fim_hora,
    tetoDiario: campaign.teto_diario,
    tetoHorario: campaign.teto_horario,
  };
  const numbers = await numbersOfCampaign(admin, campaign);


  const knobsOfPrimary = await loadChannelKnobs(pool, campaign.organization_id, campaign.channel_session_id);


  const usesState = pacing.intervaloSegundos !== null || pacing.tetoDiario !== null || pacing.tetoHorario !== null;
  const state = usesState
    ? await estadoDeEnvio(admin, campaign.id, now, knobsOfPrimary.knobs.timezone)
    : { ultimoEnvio: null, enviadasHoje: 0, enviadasNaUltimaHora: 0 };
  const ofPacing = podeMandarAgora(pacing, state, now, knobsOfPrimary.knobs.timezone);
  if (!ofPacing.pode) {


    const next = proximaTentativa(ofPacing, now);
    if (next) {
      await admin
        .from("campaign_recipients")
        .update({ next_attempt_at: next.toISOString() })
        .eq("id", target.id)
        .eq("status", "pending");
    }
    return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: `ritmo:${ofPacing.motivo}` };
  }



  const withTemplate = campaign.message_mode === "template";
  const divide = !withTemplate && campaign.split_messages === true;
  const frozen = target.rendered_body ?? campaign.message_body ?? "";
  const bubblesExpected = baloesDaCampanha(frozen, divide).length;


  const available: NumeroDisponivel[] = [];
  const knobsByNumber = new Map<string, Awaited<ReturnType<typeof loadChannelKnobs>>>();
  for (const sessionId of numbers) {
    const k =
      sessionId === campaign.channel_session_id
        ? knobsOfPrimary
        : await loadChannelKnobs(pool, campaign.organization_id, sessionId);
    knobsByNumber.set(sessionId, k);

    const { data: channel } = await admin
      .from("channel_sessions")
      .select("daily_message_limit, status, provider")
      .eq("organization_id", campaign.organization_id)
      .eq("id", sessionId)
      .maybeSingle();
    const row = channel as { daily_message_limit: number | null; status: string; provider: string | null } | null;


    if (!row || row.status !== "WORKING") continue;

    const stateOfNumber = await loadPacingState(pool, campaign.organization_id, sessionId, {
      now: now,
      timezone: k.knobs.timezone,
      numberActivatedAt: k.numberActivatedAt,
    });
    const decision = decidePacing({
      now: now,
      knobs: k.knobs,


      state: { ...stateOfNumber, sentToday: stateOfNumber.sentToday + bubblesExpected - 1 },
      crmDailyLimit: row.daily_message_limit ?? null,


      banRisk: canalTemRiscoDeBanimento(row.provider),
    });
    available.push({
      sessionId,
      folgaDoDia:
        row.daily_message_limit === null
          ? null
          : Math.max(0, row.daily_message_limit - stateOfNumber.sentToday),

      podeAgora: decision.allow && decision.waitMs === 0 && !numbersAlreadyUsed.has(sessionId),
      ultimoEnvio: stateOfNumber.lastSentAt,
    });
  }

  const choice = escolherNumero(available, await numberOfHistory(admin, campaign, target.contact_id));
  if (!choice) {


    return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "canal:sem_numero_livre" };
  }
  const chosenSession = choice.sessionId;
  const knobs = knobsByNumber.get(chosenSession)!.knobs;



  const messageId = randomUUID();
  const reservation = await reservarDestinatario(admin, target.id, now);
  if (!reservation.reservado) {
    return {
      enviadas: 0,
      pulados: 0,
      concluidas: 0,
      detalhe: reservation.erro ? `erro_na_reserva:${reservation.erro.slice(0, 40)}` : "ja_reservado",
    };
  }



  const templateValues = withTemplate ? frozenValues(target.variables) : null;
  if (withTemplate && templateValues === null) {
    await admin
      .from("campaign_recipients")
      .update({ status: "failed", last_error_code: "modelo_sem_valores", sending_at: null })
      .eq("id", target.id)
      .eq("status", "sending");
    return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "falha:modelo_sem_valores" };
  }
  const body = withTemplate
    ? frozen
    : renderizar(frozen, { nome: nomeDoContato(contact) }, { agora: now, fuso: knobs.timezone }).texto;
  const content: ConteudoDoEnvio = withTemplate
    ? {
        type: "template",
        template_name: campaign.provider_template_name ?? "",
        template_language: campaign.provider_template_language ?? "",
        template_values: templateValues ?? {},
        body: body,
      }
    : { type: "text", body: body };

  try {
    const boundary = await beginServiceAtOrigin(
      admin,
      campaign.organization_id,
      target.contact_id,
      chosenSession,
    );
    await admin
      .from("campaign_recipients")
      .update({ conversation_id: boundary.conversation_id, channel_session_id: chosenSession })
      .eq("id", target.id);



    const bubbles = withTemplate ? [body] : baloesDaCampanha(body, divide, bubblesExpected);
    const bubbleClock = Date.now();
    const { primeira: first, desfecho: message, indiceDoDesfecho: indexOfOutcome } = await enviarEmBaloes(bubbles, {
      enviar: (text, i) =>
        sendMessageHandler(
          admin,
          {
            organization_id: campaign.organization_id,
            serviceBoundary: boundary,
            proactiveContext: { organizationId: campaign.organization_id, contactId: target.contact_id },
            actor: { type: "webhook_source", id: `campaign:${campaign.id}` },
            requestId: i === 0 ? `campaign:${campaign.id}:${target.id}` : `campaign:${campaign.id}:${target.id}:${i}`,
            internalMessageId: i === 0 ? messageId : randomUUID(),
          } as Parameters<typeof sendMessageHandler>[1],
          {
            conversation_id: boundary.conversation_id,
            ...content,
            ...(content.type === "text" ? { body: text } : {}),
            metadata: {
              source: "campaign",
              campaign_id: campaign.id,
              campaign_recipient_id: target.id,
              campaign_content_version: campaign.content_version,
              idempotency_key: i === 0 ? `campaign:${target.id}` : `campaign:${target.id}:${i}`,
            },
          } as Parameters<typeof sendMessageHandler>[2],
        ),


      registrar: (i) =>
        recordSend(
          pool,
          campaign.organization_id,
          chosenSession,
          i === 0 ? now : new Date(now.getTime() + (Date.now() - bubbleClock)),
        ),


      esperar: () => new Promise((ok) => setTimeout(ok, pausaEntreBaloes(knobs))),
    });



    const status = message.status;
    const failed = status === "failed";
    const errorLocal = message;
    const codeOfFailure = failed ? codigoDaPlataforma(errorLocal.error_code, errorLocal.error_message) : null;



    if (failed && indexOfOutcome === 0 && ehLimiteDeVelocidade(codeOfFailure, errorLocal.error_message)) {
      await admin
        .from("campaign_recipients")
        .update({
          status: "pending",
          sending_at: null,
          next_attempt_at: new Date(now.getTime() + 60_000).toISOString(),
          last_error_code: "limite_de_velocidade",
          last_error_detail: (errorLocal.error_message ?? "").slice(0, 300) || null,
        })
        .eq("id", target.id)
        .eq("status", "sending");
      return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: `limite:${codeOfFailure ?? "429"}` };
    }

    await admin
      .from("campaign_recipients")
      .update({
        status: failed ? "failed" : "sent",
        sent_at: failed ? null : now.toISOString(),


        last_error_code: failed ? (codeOfFailure ?? "send_failed") : null,
        last_error_detail: failed ? (errorLocal.error_message ?? null) : null,


        message_id: first.id ?? messageId,
      })
      .eq("id", target.id)
      .eq("status", "sending");

    if (failed && falhaDoEnvioInteiro(codeOfFailure)) {
      await pauseByFailure(
        admin,
        campaign.id,
        { codigo: codeOfFailure!, detalhe: fraseDaFalha(codeOfFailure, errorLocal.error_message) },
        now,
      );
      return { enviadas: 0, pulados: 0, concluidas: 0, detalhe: `pausada:${codeOfFailure}` };
    }

    return {
      enviadas: failed ? 0 : 1,
      pulados: 0,
      concluidas: 0,
      detalhe: `enviado:${status ?? "?"}:${choice.motivo}`,
      numero: chosenSession,
    };
  } catch (err) {
    logger.warn("[campanha] envio falhou", { campanha: campaign.id, destinatario: target.id });

    return {
      enviadas: 0,
      pulados: 0,
      concluidas: 0,
      detalhe: await registrarExcecaoDoEnvio(admin, target.id, err),
      numero: chosenSession,
    };
  }
}


export async function registrarExcecaoDoEnvio(
  admin: SupabaseClient,
  recipientId: string,
  err: unknown,
): Promise<string> {
  if (err instanceof OrgNaoOperanteError) {
    await admin
      .from("campaign_recipients")
      .update({ status: "pending", sending_at: null })
      .eq("id", recipientId)
      .eq("status", "sending");
    return "org_nao_operante";
  }
  const reasonError = err instanceof Error ? err.message : String(err);
  await admin
    .from("campaign_recipients")
    .update({
      status: "failed",
      last_error_code: "send_exception",
      last_error_detail: reasonError.slice(0, 300),
    })
    .eq("id", recipientId)
    .eq("status", "sending");
  return "falhou";
}


export async function reservarDestinatario(
  admin: SupabaseClient,
  recipientId: string,
  now: Date,
): Promise<{ reservado: boolean; erro?: string }> {
  const { data, error } = await admin
    .from("campaign_recipients")
    .update({
      status: "sending",
      sending_at: now.toISOString(),
      last_attempt_at: now.toISOString(),
      attempt_count: 1,
    })
    .eq("id", recipientId)
    .eq("status", "pending")
    .select("id");
  if (error) {
    logger.warn("[campanha] reserva do destinatário falhou", {
      destinatario: recipientId,
      motivo: error.message,
    });
    return { reservado: false, erro: error.message };
  }
  return { reservado: (data ?? []).length > 0 };
}


async function numbersOfCampaign(admin: SupabaseClient, campaign: CampaignRow): Promise<string[]> {
  const { data, error } = await admin
    .from("campaign_channel_sessions")
    .select("channel_session_id")
    .eq("organization_id", campaign.organization_id)
    .eq("campaign_id", campaign.id);
  if (error) {
    logger.warn("[campanha] pool de números falhou; seguindo pelo principal", {
      campanha: campaign.id,
      motivo: error.message,
    });
    return [campaign.channel_session_id];
  }
  return poolDaCampanha(
    campaign.channel_session_id,
    (data ?? []).map((l) => (l as { channel_session_id: string }).channel_session_id),
  );
}


async function numberOfHistory(
  admin: SupabaseClient,
  campaign: CampaignRow,
  contactId: string,
): Promise<string | null> {
  const { data } = await admin
    .from("conversations")
    .select("channel_session_id, last_message_at")
    .eq("organization_id", campaign.organization_id)
    .eq("contact_id", contactId)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(1);
  const row = (data ?? [])[0] as { channel_session_id: string } | undefined;
  return row?.channel_session_id ?? null;
}


export { TEXTO_DA_EXCLUSAO };



function frozenValues(variables: unknown): Record<string, string> | null {
  if (!variables || typeof variables !== "object") return null;
  const template = (variables as Record<string, unknown>).modelo;
  if (!template || typeof template !== "object" || Array.isArray(template)) return null;
  const output: Record<string, string> = {};
  for (const [k, v] of Object.entries(template as Record<string, unknown>)) {
    if (typeof v === "string") output[k] = v;
  }
  return output;
}


export async function falhaQueParaACampanha(
  admin: SupabaseClient,
  campaign: Pick<CampaignRow, "id" | "started_at" | "paused_at">,
): Promise<{ codigo: string; detalhe: string | null } | null> {
  const since = [campaign.started_at, campaign.paused_at]
    .filter((d): d is string => typeof d === "string")
    .sort()
    .pop();
  let query = admin
    .from("campaign_recipients")
    .select("last_error_code, last_error_detail")
    .eq("campaign_id", campaign.id)
    .eq("status", "failed")
    .order("updated_at", { ascending: false })
    .limit(20);
  if (since) query = query.gt("updated_at", since);
  const { data } = await query;
  for (const row of (data ?? []) as Array<{ last_error_code: string | null; last_error_detail: string | null }>) {
    const code = codigoDaPlataforma(row.last_error_code, row.last_error_detail);
    if (falhaDoEnvioInteiro(code)) {
      return { codigo: code!, detalhe: fraseDaFalha(code, row.last_error_detail) };
    }
  }
  return null;
}


async function pauseByFailure(
  admin: SupabaseClient,
  campaignId: string,
  failure: { codigo: string; detalhe: string | null },
  now: Date,
): Promise<void> {
  await admin
    .from("campaigns")
    .update({
      status: "paused",
      paused_at: now.toISOString(),
      failure_code: failure.codigo,
      failure_detail: failure.detalhe,
    })
    .eq("id", campaignId)
    .eq("status", "running");
}
