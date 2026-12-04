import { canalQueReportaConversao } from "@/lib/channels/conversao-pelo-canal";
import type { ChannelConversionInput, ChannelConversionResult } from "@/lib/channels/types";
import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { lerCredencial } from "@/lib/plataformas-de-anuncio/credenciais";
import { transporteDe, ehPlataformaConhecida } from "@/lib/plataformas-de-anuncio/registry";
import type {
  ConversaoOffline,
  NomeDoEvento,
  ResultadoDeEnvio,
} from "@/lib/plataformas-de-anuncio/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { lerAtribuicao } from "./leitura-da-atribuicao";
import { lerValorDaConversa } from "./valor-da-conversa";
import { lerVendaPeloCanal } from "./venda-pelo-canal";
import { ehEventoDeEtapa } from "./regras-google";
import {
  EVENTOS_DE_ETAPA_NO_CANAL,
  ehEventoDeEtapaMeta,
  rotuloDoEventoDaMeta,
} from "./regras-meta";
import { lerRegistro, registraEnvio } from "./registro-de-envio";

const CONSUMER_KEY = "conversoes.venda";

const WAIT_DEFAULT_MS = 5 * 60 * 1000;

const ok = (status: HandlerResult["status"], detail?: string): HandlerResult => ({
  consumer_key: CONSUMER_KEY,
  status,
  detail,
});

export interface EventoDeEtapa {
  ocorridoEm: string;
  evento?: NomeDoEvento;
  googleActionId?: string;
  eventoMeta?: string;
}

export async function processarConversao(
  row: EventRow,
  qualification?: EventoDeEtapa,
): Promise<HandlerResult> {
  const EVENT: NomeDoEvento = qualification ? (qualification.evento ?? "QualifiedLead") : "Purchase";
  if (
    !qualification &&
    row.event_type === "ad_conversion.retry_requested" &&
    (ehEventoDeEtapa(row.payload.event_name) ||
      ehEventoDeEtapaMeta(row.payload.event_name) ||
      row.payload.event_name === "LeadSubmitted")
  )
    return ok("skipped", "outro_evento");
  if (!row.entity_id) return ok("skipped", "sem_entidade");

  const admin = createAdminClient();

  // ⚠️ Filtro de organização junto do id: o client é service-role e bypassa RLS.
  const { data, error } = await admin
    .from("crm_leads")
    .select("id, status, value_cents, currency, closed_at, contact_id")
    .eq("id", row.entity_id)
    .eq("organization_id", row.organization_id)
    .maybeSingle();

  if (error) {
    return {
      consumer_key: CONSUMER_KEY,
      status: "retry",
      retry_at: new Date(Date.now() + WAIT_DEFAULT_MS).toISOString(),
      detail: `reading the lead failed: ${error.message}`,
    };
  }
  if (!data) return ok("skipped", "lead_inexistente");

  const lead = data as {
    id: string;
    status: string;
    value_cents: number | null;
    currency: string | null;
    closed_at: string | null;
    contact_id: string | null;
  };

  const record = await lerRegistro(admin, row.organization_id, lead.id, EVENT);
  if (!qualification && lead.status !== "won" && !record?.remote_request_id)
    return ok("skipped", "nao_e_ganho");
  if (record?.status === "sent") {
    return ok("skipped", "ja_enviada");
  }

  const read =
    record?.remote_request_id && ehPlataformaConhecida(record.platform)
      ? {
          temAtribuicao: true as const,
          atribuicao: { plataforma: record.platform, cliqueDeOrigem: "", telefone: null },
        }
      : await lerAtribuicao(admin, row.organization_id, lead.contact_id);
  if (!read.temAtribuicao) return ok("skipped", read.motivo);

  const { plataforma: platformLocal, cliqueDeOrigem: clickOfSource, telefone: phoneLocal } = read.atribuicao;
  const identityOfBrowser =
    "identidadeDoNavegador" in read.atribuicao ? read.atribuicao.identidadeDoNavegador : undefined;
  const identifiersGoogle =
    "identificadoresGoogle" in read.atribuicao
      ? read.atribuicao.identificadoresGoogle
      : undefined;
  if (qualification && !qualification.eventoMeta && platformLocal !== "google_ads")
    return ok("skipped", "qualificacao_sem_origem_google");
  if (qualification?.eventoMeta && platformLocal !== "meta_ads")
    return ok("skipped", "etapa_sem_origem_meta");

  let valueOfSale: number | null =
    lead.value_cents !== null && lead.value_cents > 0 ? lead.value_cents : null;
  let currencyOfSale: string | null = lead.currency;
  let detailOfValue: string | null = null;

  const registers = (
    status: "sent" | "skipped" | "error",
    reason: string | null,
    detailLocal?: string,
    protocol?: string | null,
    requestedIn?: string | null,
  ) =>
    registraEnvio(admin, {
      organizationId: row.organization_id,
      leadId: lead.id,
      plataforma: platformLocal,
      evento: EVENT,
      status,
      motivo: reason,
      eventoId: `${lead.id}:${EVENT}`,
      valorCentavos: qualification
        ? null
        : record?.remote_request_id
          ? record.value_cents
          : valueOfSale,
      ...(qualification
        ? {
            ocorridoEm: record?.event_occurred_at ?? qualification.ocorridoEm,
            googleActionId: record?.google_action_id ?? qualification.googleActionId,
            metaEventName: record?.meta_event_name ?? qualification.eventoMeta,
          }
        : {}),
      moeda: record?.remote_request_id ? record.currency : currencyOfSale,
      detalhe: detailLocal ?? detailOfValue,
      protocolo: protocol,
      solicitadoEm: requestedIn,
    });

  const transport = transporteDe(platformLocal);
  if (!transport) {
    await registers("skipped", "plataforma_sem_transporte");
    return ok("skipped", "plataforma_sem_transporte");
  }

  const valueCanComeOfConversation =
    !qualification &&
    !record?.remote_request_id &&
    valueOfSale === null &&
    platformLocal === "meta_ads";
  let withoutValue = !qualification && !record?.remote_request_id && valueOfSale === null;
  const readValueInConversation = async () => {
    const readLocal = await lerValorDaConversa(
      admin,
      row.organization_id,
      lead.contact_id,
      lead.currency ?? "BRL",
    );
    if (readLocal.ok) {
      valueOfSale = readLocal.valorCentavos;
      currencyOfSale = readLocal.moeda;
      detailOfValue = readLocal.produto
        ? `Value read from the conversation (${readLocal.produto}): "${readLocal.trecho}"`
        : `Value read from the conversation: "${readLocal.trecho}"`;
    } else {
      detailOfValue = readLocal.motivo;
    }
    withoutValue = valueOfSale === null;
  };
  if (withoutValue && platformLocal !== "google_ads" && !valueCanComeOfConversation) {
    await registers("skipped", "sem_valor");
    return ok("skipped", "sem_valor");
  }

  const credential = await lerCredencial(admin, row.organization_id, platformLocal, {
    exigirAcaoDeVenda: !qualification,
  });
  if (!credential.ok) {
    if (credential.motivo === "leitura_indisponivel")
      throw new Error("Connection reading unavailable.");

    const eventInChannel = eventToChannel(qualification, record?.meta_event_name);
    if (
      credential.motivo === "sem_conexao" &&
      platformLocal === "meta_ads" &&
      eventInChannel !== null &&
      !record?.remote_request_id &&
      (qualification !== undefined || valueOfSale !== null || valueCanComeOfConversation)
    ) {
      let channel = null;
      try {
        if (await lerVendaPeloCanal(admin, row.organization_id))
          channel = await canalQueReportaConversao(admin, row.organization_id, lead.contact_id);
      } catch (err) {
        return {
          consumer_key: CONSUMER_KEY,
          status: "retry",
          retry_at: new Date(Date.now() + WAIT_DEFAULT_MS).toISOString(),
          detail: `reading the channel failed: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
      if (channel && valueCanComeOfConversation) await readValueInConversation();
      if (channel && (qualification !== undefined || valueOfSale !== null)) {
        const by = await channel.reportar({
          event: eventInChannel,
          eventId: `${lead.id}:${EVENT}`,
          occurredAt: new Date(
            qualification
              ? (record?.event_occurred_at ?? qualification.ocorridoEm)
              : (lead.closed_at ?? row.created_at ?? Date.now()),
          ),
          phone: phoneLocal,
          valueCents: qualification ? null : valueOfSale,
          currency: currencyOfSale ?? "BRL",
        });
        return outcomeLocal(ofChannel(by), false);
      }
    }

    const outsideOfVocabularyOfChannel =
      credential.motivo === "sem_conexao" &&
      platformLocal === "meta_ads" &&
      Boolean(qualification?.eventoMeta) &&
      eventInChannel === null;
    const reasonOfPendingItem = outsideOfVocabularyOfChannel
      ? EVENT_OUTSIDE_OF_CHANNEL
      : withoutValue
        ? "sem_valor"
        : credential.motivo;
    await registers(
      "skipped",
      reasonOfPendingItem,
      outsideOfVocabularyOfChannel
        ? eventOutsideOfChannel(record?.meta_event_name ?? qualification?.eventoMeta ?? "")
        : undefined,
    );
    return ok("skipped", reasonOfPendingItem);
  }

  if (valueCanComeOfConversation) await readValueInConversation();
  const modeOfValue =
    platformLocal === "google_ads"
      ? (credential.credencial.google?.modoDeValorDaVenda ?? "obrigatorio")
      : "obrigatorio";
  if (withoutValue && modeOfValue === "obrigatorio") {
    await registers("skipped", "sem_valor");
    return ok("skipped", "sem_valor");
  }
  if (!qualification && modeOfValue === "nunca") valueOfSale = null;

  const actionOfGoogle = record?.google_action_id ?? qualification?.googleActionId;
  if (qualification && actionOfGoogle && credential.credencial.google) {
    credential.credencial.google.conversionActionId = actionOfGoogle;
  }
  if (qualification && !record?.event_occurred_at) {
    await registers("skipped", "nova_tentativa_agendada");
    const saved = await lerRegistro(admin, row.organization_id, lead.id, EVENT);
    if (qualification.eventoMeta) {
      if (!saved?.event_occurred_at || !saved.meta_event_name)
        throw new Error("Stage event snapshot missing.");
      qualification = { ocorridoEm: saved.event_occurred_at, eventoMeta: saved.meta_event_name };
    } else {
      if (!saved?.event_occurred_at || !saved.google_action_id)
        throw new Error("Qualification snapshot missing.");
      qualification = {
        ocorridoEm: saved.event_occurred_at,
        googleActionId: saved.google_action_id,
      };
      if (credential.credencial.google)
        credential.credencial.google.conversionActionId = saved.google_action_id;
    }
  }

  const conversion: ConversaoOffline = {
    organizationId: row.organization_id,
    leadId: lead.id,
    evento: EVENT,
    eventoId: `${lead.id}:${EVENT}`,
    ocorridoEm: new Date(
      qualification
        ? (record?.event_occurred_at ?? qualification.ocorridoEm)
        : (lead.closed_at ?? row.created_at ?? Date.now()),
    ),
    cliqueDeOrigem: clickOfSource,
    identidadeDoNavegador: identityOfBrowser,
    identificadoresGoogle: identifiersGoogle,
    telefone: phoneLocal,
    moeda: currencyOfSale ?? "BRL",
    valorCentavos: qualification ? null : valueOfSale,
    eventoNaPlataforma: qualification?.eventoMeta
      ? (record?.meta_event_name ?? qualification.eventoMeta)
      : null,
  };

  const result =
    record?.remote_request_id && transport.consultar
      ? await transport.consultar(credential.credencial, record.remote_request_id)
      : await transport.enviar(credential.credencial, conversion);

  return outcomeLocal(result, Boolean(credential.credencial.testEventCode));

  async function outcomeLocal(
    resultLocal: ResultadoDeEnvio,
    modeOfTest: boolean,
  ): Promise<HandlerResult> {
    if (resultLocal.tipo === "processando") {
      const requestedInLocal =
        record?.remote_request_id === resultLocal.protocolo
          ? (record.remote_requested_at ?? new Date().toISOString())
          : new Date().toISOString();
      const expired = Date.now() - new Date(requestedInLocal).getTime() > 24 * 60 * 60 * 1000;
      await registers(
        "skipped",
        expired ? "processamento_demorado" : "aguardando_processamento",
        resultLocal.detalhe,
        resultLocal.protocolo,
        requestedInLocal,
      );
      if (expired) return ok("skipped", "processamento_demorado");
      return {
        consumer_key: CONSUMER_KEY,
        status: "retry",
        retry_at: new Date(Date.now() + WAIT_DEFAULT_MS).toISOString(),
        detail: resultLocal.detalhe,
      };
    }

    if (resultLocal.tipo === "ok") {
      if (modeOfTest) {
        await registers(
          "skipped",
          "evento_de_teste",
          "Event received in test mode. Turn off the test before reporting the real sale.",
        );
        return ok("skipped", "evento_de_teste");
      }
      await registers("sent", null, resultLocal.detalhe);
      return ok("ok", `conversion reported (${platformLocal})`);
    }

    if (resultLocal.tipo === "transitorio") {
      if (
        record?.remote_requested_at &&
        Date.now() - new Date(record.remote_requested_at).getTime() > 24 * 60 * 60 * 1000
      ) {
        await registers("skipped", "processamento_demorado", resultLocal.detalhe);
        return ok("skipped", "processamento_demorado");
      }
      await registers("skipped", "nova_tentativa_agendada", resultLocal.detalhe);
      return {
        consumer_key: CONSUMER_KEY,
        status: "retry",
        retry_at: new Date(Date.now() + (resultLocal.tentarEmMs ?? WAIT_DEFAULT_MS)).toISOString(),
        detail: resultLocal.detalhe,
      };
    }

    await registers(
      "error",
      "recusado_pela_plataforma",
      resultLocal.detalhe,
      resultLocal.rejeicaoConfirmada ? null : undefined,
    );
    return ok("skipped", "recusado_pela_plataforma");
  }
}

const EVENT_OUTSIDE_OF_CHANNEL = "evento_fora_do_canal";

function eventOutsideOfChannel(name: string): string {
  return `Event chosen: ${rotuloDoEventoDaMeta(name)} (${name}).`;
}

function eventToChannel(
  qualificationLocal: EventoDeEtapa | undefined,
  snapshot: string | null | undefined,
): ChannelConversionInput["event"] | null {
  if (!qualificationLocal) return "Purchase";
  if (!qualificationLocal.eventoMeta) return null;
  const nameLocal = snapshot ?? qualificationLocal.eventoMeta;
  return EVENTOS_DE_ETAPA_NO_CANAL.find((e) => e === nameLocal) ?? null;
}

function ofChannel(r: ChannelConversionResult): ResultadoDeEnvio {
  if (r.outcome === "ok") return { tipo: "ok", detalhe: r.detail };
  if (r.outcome === "retry")
    return { tipo: "transitorio", detalhe: r.detail, tentarEmMs: r.retryInMs };
  return { tipo: "permanente", detalhe: r.detail };
}

async function handle(row: EventRow): Promise<HandlerResult> {
  try {
    return await processarConversao(row);
  } catch {
    return {
      consumer_key: CONSUMER_KEY,
      status: "retry",
      retry_at: new Date(Date.now() + WAIT_DEFAULT_MS).toISOString(),
      detail: "Failed to read or record the conversion. A new attempt has been scheduled.",
    };
  }
}

export const conversaoDeVendaHandler: EventHandler = {
  key: CONSUMER_KEY,
  naOrgParada: "pula",
  events: ["lead.won", "lead.stage_changed", "ad_conversion.retry_requested"],
  handle,
};
