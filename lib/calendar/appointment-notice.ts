import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";

import { localDayISO, instantFor, partsInTimeZone } from "@/lib/calendar/time-zone";
import {
  CHANNEL_DEFERRAL_MS,
  REQUEST_DRAIN_DEFERRAL_MS,
  MAX_EVENT_AGE_MS,
  CLAIM_WINDOW_MS,
  ABSOLUTE_ATTEMPT_CAP,
  SEND_ATTEMPT_CAP,
  CHANNEL_ATTEMPT_CAP,
  DELIVERY_TTL_MS,
  mask,
  type NoticeDb,
  type NoticeChannel,
  type NoticePacing,
  type NoticeTransport,
} from "@/lib/escalation/notice-on-support";
import type { NoticeDeliveryError } from "@/lib/escalation/notice-vocabulary";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { logger } from "@/lib/logger";

import {
  buildAppointmentNotice,
  buildDailySummary,
  authorOrigin,
  type SummaryRow,
  type OvernightChange,
} from "./appointment-notice-text";
import {
  APPOINTMENT_NOTICE_EVENTS,
  type AppointmentDeliveryTarget,
  type AppointmentNoticeEvent,
  type AppointmentDeliveryStatus,
} from "./appointment-notice-vocabulary";

export const SUMMARY_HOUR = 7;
export const OVERNIGHT_START_HOUR = 22;
export const SUMMARY_CUTOFF_HOUR = 10;

export function isOvernight(localTime: number): boolean {
  return localTime >= OVERNIGHT_START_HOUR || localTime < SUMMARY_HOUR;
}

const LIVE_STATUSES = new Set(["pending", "confirmed"]);

export interface AppointmentNoticeConfig {
  organization_id: string;
  channel_session_id: string | null;
  telefone_destino: string | null;
  grupo_destino: string | null;
  ligado: boolean;
  lembrar_antes?: boolean;
}

export interface NoticeDestination {
  alvo: AppointmentDeliveryTarget;
  destino: string;
}

export function destinationsFor(cfg: AppointmentNoticeConfig): NoticeDestination[] {
  const destinations: NoticeDestination[] = [];
  if (cfg.telefone_destino) destinations.push({ alvo: "numero", destino: cfg.telefone_destino });
  if (cfg.grupo_destino) destinations.push({ alvo: "grupo", destino: cfg.grupo_destino });
  return destinations;
}

export interface NoticeAppointment {
  id: string;
  status: string;
  starts_at: string;
  contact_id: string | null;
  owner_user_id: string | null;
  event_type_id: string | null;
  title: string | null;
  created_by_kind: string | null;
}

export interface AppointmentDelivery {
  id: string;
  organization_id: string;
  appointment_id: string | null;
  evento: string | null;
  alvo: AppointmentDeliveryTarget;
  destino: string;
  status: AppointmentDeliveryStatus | string;
  tentativas: number;
  created_at: string;
  updated_at: string;
}

export interface AppointmentDeliveryPatch {
  status?: AppointmentDeliveryStatus;
  tentativas?: number;
  erro_codigo?: NoticeDeliveryError | null;
  external_id?: string | null;
  corpo_hash?: string | null;
  enviado_em?: string | null;
}

export interface AppointmentNoticeDb
  extends Pick<
    NoticeDb,
    "carregaCanal" | "destinoEhDaPropriaOrganizacao" | "contatoAnonimizado" | "nomeDoContato" | "marcaDaOrganizacao"
  > {
  carregaConfig(orgId: string): Promise<AppointmentNoticeConfig | null>;
  fusoDaOrganizacao(orgId: string): Promise<string>;
  carregaAgendamento(orgId: string, appointmentId: string): Promise<NoticeAppointment | null>;
  nomeDoServico(orgId: string, eventTypeId: string): Promise<string | null>;
  nomeDoProfissional(orgId: string, userId: string): Promise<string | null>;
  reivindicaAviso(entry: {
    organizationId: string;
    eventId: string;
    appointmentId: string;
    evento: AppointmentNoticeEvent;
    alvo: AppointmentDeliveryTarget;
    destino: string;
    channelSessionId: string;
    status: "pendente" | "para_o_resumo";
  }): Promise<{ criada: boolean; entrega: AppointmentDelivery | null }>;
  reivindicaResumo(entry: {
    organizationId: string;
    dia: string;
    alvo: AppointmentDeliveryTarget;
    destino: string;
    channelSessionId: string;
  }): Promise<{ criada: boolean; entrega: AppointmentDelivery | null }>;
  atualizaEntrega(orgId: string, deliveryId: string, patch: AppointmentDeliveryPatch): Promise<void>;
  cancelaPendentesDoAgendamento(orgId: string, appointmentId: string, exceptEventId: string): Promise<number>;
  houveAvisoEnviado(orgId: string, appointmentId: string, target: AppointmentDeliveryTarget): Promise<boolean>;
  agendaEntre(orgId: string, start: Date, end: Date): Promise<NoticeAppointment[]>;
  represadasParaOResumo(
    orgId: string,
    target: AppointmentDeliveryTarget,
  ): Promise<Array<{ entrega: AppointmentDelivery; agendamento: NoticeAppointment | null }>>;
  marcaNoResumo(orgId: string, deliveryIds: string[]): Promise<void>;
}

export interface AppointmentNoticeDeps {
  db: AppointmentNoticeDb;
  transporte: NoticeTransport;
  pacing: NoticePacing;
  clock: () => Date;
  origemDoDreno: () => "worker" | "request";
  audita: (entry: {
    action: "calendar.whatsapp_notice_sent" | "calendar.whatsapp_notice_failed";
    organizationId: string;
    resourceId: string;
    metadata: Record<string, unknown>;
  }) => void;
}

export interface AppointmentNoticeOutcome {
  status: "ok" | "skipped" | "retry";
  detail: string;
  retry_at?: string;
}

const skipped = (detail: string): AppointmentNoticeOutcome => ({ status: "skipped", detail });
const retry = (when: Date, detail: string): AppointmentNoticeOutcome => ({
  status: "retry",
  detail,
  retry_at: when.toISOString(),
});

export function combineOutcomes(
  byDestination: Array<{ alvo: AppointmentDeliveryTarget; desfecho: AppointmentNoticeOutcome }>,
): AppointmentNoticeOutcome {
  const [unique] = byDestination;
  if (byDestination.length === 1 && unique) return unique.desfecho;
  const detail = byDestination.map((d) => `${d.alvo}:${d.desfecho.detail}`).join(" | ");
  const whens = byDestination.flatMap((d) => (d.desfecho.retry_at ? [Date.parse(d.desfecho.retry_at)] : []));
  if (whens.length > 0) return retry(new Date(Math.min(...whens)), detail);
  if (byDestination.some((d) => d.desfecho.status === "ok")) return { status: "ok", detail };
  return skipped(detail);
}

async function byDestination(
  destinations: NoticeDestination[],
  now: Date,
  notify: (d: NoticeDestination) => Promise<AppointmentNoticeOutcome>,
): Promise<AppointmentNoticeOutcome> {
  const outcomes: Array<{ alvo: AppointmentDeliveryTarget; desfecho: AppointmentNoticeOutcome }> = [];
  for (const d of destinations) {
    if (d.alvo === "numero") {
      outcomes.push({ alvo: d.alvo, desfecho: await notify(d) });
      continue;
    }
    try {
      outcomes.push({ alvo: d.alvo, desfecho: await notify(d) });
    } catch (err) {
      logger.warn("[aviso-de-agendamento] envio ao grupo falhou", { causa: err instanceof Error ? err.name : "erro" });
      outcomes.push({ alvo: d.alvo, desfecho: retry(new Date(now.getTime() + CHANNEL_DEFERRAL_MS), "group failed") });
    }
  }
  return combineOutcomes(outcomes);
}
const textOrNull = (v: unknown): string | null => (typeof v === "string" && v.trim().length > 0 ? v : null);

function isNoticeEvent(type: string): type is AppointmentNoticeEvent {
  return (APPOINTMENT_NOTICE_EVENTS as readonly string[]).includes(type);
}

function exceededLimit(row: EventRow, now: Date): boolean {
  if (!row.created_at) return false;
  const issued = Date.parse(row.created_at);
  if (Number.isNaN(issued)) return false;
  return now.getTime() - issued > MAX_EVENT_AGE_MS;
}

export async function applyAppointmentNotice(
  deps: AppointmentNoticeDeps,
  row: EventRow,
): Promise<AppointmentNoticeOutcome> {
  if (!isNoticeEvent(row.event_type)) return skipped("evento_ignorado");
  const event = row.event_type;
  const now = deps.clock();
  const orgId = row.organization_id;
  const appointmentId = textOrNull(row.payload.appointment_id) ?? textOrNull(row.entity_id);
  if (!appointmentId) return skipped("payload_incompleto");

  let cancelled = 0;
  if (event === "appointment.cancelled") {
    cancelled = await deps.db.cancelaPendentesDoAgendamento(orgId, appointmentId, row.id);
  }

  if (deps.origemDoDreno() === "request") {
    return retry(new Date(now.getTime() + REQUEST_DRAIN_DEFERRAL_MS), "adiado: dreno dentro do webhook");
  }

  const cfg = await deps.db.carregaConfig(orgId);
  const destinations = cfg ? destinationsFor(cfg) : [];
  if (!cfg || !cfg.ligado || !cfg.channel_session_id || destinations.length === 0) {
    return skipped(cancelled > 0 ? `cancelado=${cancelled}:sem_configuracao` : "sem_configuracao");
  }
  const channelSessionId = cfg.channel_session_id;

  if (exceededLimit(row, now)) return skipped("evento_velho");

  const appointment = await deps.db.carregaAgendamento(orgId, appointmentId);
  if (!appointment) return skipped("agendamento_inexistente");
  if (event !== "appointment.cancelled" && !LIVE_STATUSES.has(appointment.status)) {
    return skipped(`agendamento_${appointment.status}`);
  }

  const timezone = await deps.db.fusoDaOrganizacao(orgId);
  const earlyMorning = isOvernight(partsInTimeZone(now, timezone).hora);

  const ctx = { row, evento: event, orgId, appointmentId, agendamento: appointment, channelSessionId, fuso: timezone, madrugada: earlyMorning, agora: now, canceladas: cancelled };
  return await byDestination(destinations, now, (d) => notifyOneDestination(deps, { ...ctx, ...d }));
}

async function notifyOneDestination(
  deps: AppointmentNoticeDeps,
  ctx: NoticeDestination & {
    row: EventRow;
    evento: AppointmentNoticeEvent;
    orgId: string;
    appointmentId: string;
    agendamento: NoticeAppointment;
    channelSessionId: string;
    fuso: string;
    madrugada: boolean;
    agora: Date;
    canceladas: number;
  },
): Promise<AppointmentNoticeOutcome> {
  const { row, evento: event, orgId, appointmentId, agendamento: appointment, channelSessionId, fuso: timezone, madrugada: earlyMorning, agora: now, alvo: target, destino: destination, canceladas: cancelled } =
    ctx;

  if (event === "appointment.cancelled" && cancelled > 0 && !(await deps.db.houveAvisoEnviado(orgId, appointmentId, target))) {
    return { status: "ok", detail: `cancelado=${cancelled}:nada_a_avisar` };
  }

  const { criada: created, entrega: delivery } = await deps.db.reivindicaAviso({
    organizationId: orgId,
    eventId: row.id,
    appointmentId,
    evento: event,
    alvo: target,
    destino: destination,
    channelSessionId,
    status: earlyMorning ? "para_o_resumo" : "pendente",
  });
  if (!delivery) return skipped("reivindicacao_sem_linha");
  if (created && earlyMorning) return skipped("madrugada:vai_no_resumo");

  if (!created) {
    if (delivery.status !== "pendente") return skipped(`ja_resolvido:${delivery.status}`);
    if (delivery.tentativas >= ABSOLUTE_ATTEMPT_CAP) {
      return await recordPermanentDeliveryFailure(deps, orgId, delivery, "indeterminado", now);
    }
    const sinceTouch = now.getTime() - Date.parse(delivery.updated_at);
    if (sinceTouch >= 0 && sinceTouch < CLAIM_WINDOW_MS) {
      return retry(new Date(now.getTime() + CLAIM_WINDOW_MS), "another round is sending this notification");
    }
  }

  const deliveryAge = now.getTime() - Date.parse(delivery.created_at);
  if (Number.isFinite(deliveryAge) && deliveryAge > DELIVERY_TTL_MS) {
    return await recordPermanentDeliveryFailure(deps, orgId, delivery, "expirou", now, "cancelado");
  }

  if (appointment.contact_id && (await deps.db.contatoAnonimizado(orgId, appointment.contact_id))) {
    await deps.db.atualizaEntrega(orgId, delivery.id, { status: "cancelado", erro_codigo: "titular_anonimizado" });
    return skipped("titular_anonimizado");
  }

  const mark = await deps.db.marcaDaOrganizacao(orgId);
  const [customer, service, professional] = await Promise.all([
    appointment.contact_id ? deps.db.nomeDoContato(orgId, appointment.contact_id) : Promise.resolve(null),
    appointment.event_type_id ? deps.db.nomeDoServico(orgId, appointment.event_type_id) : Promise.resolve(null),
    appointment.owner_user_id ? deps.db.nomeDoProfissional(orgId, appointment.owner_user_id) : Promise.resolve(null),
  ]);
  const body = buildAppointmentNotice({
    marca: mark.nome,
    idioma: mark.idioma,
    evento: event,
    cliente: customer,
    servico: service ?? appointment.title,
    inicio: new Date(appointment.starts_at),
    fuso: timezone,
    profissional: professional,
    origem: authorOrigin(row.payload.autor ?? appointment.created_by_kind),
  });

  return await deliverAppointmentNotice(deps, { orgId, channelSessionId, destino: destination, entrega: delivery, agora: now, body });
}

export async function applyDailySummary(
  deps: Omit<AppointmentNoticeDeps, "origemDoDreno">,
  orgId: string,
): Promise<AppointmentNoticeOutcome> {
  const now = deps.clock();
  const cfg = await deps.db.carregaConfig(orgId);
  const destinations = cfg ? destinationsFor(cfg) : [];
  if (!cfg || !cfg.ligado || !cfg.channel_session_id || destinations.length === 0) return skipped("sem_configuracao");
  const channelSessionId = cfg.channel_session_id;

  const timezone = await deps.db.fusoDaOrganizacao(orgId);
  const wallTime = partsInTimeZone(now, timezone);
  if (wallTime.hora < SUMMARY_HOUR || wallTime.hora >= SUMMARY_CUTOFF_HOUR) return skipped("fora_da_hora");

  return await byDestination(destinations, now, (d) =>
    summaryForOneDestination(deps, { ...d, orgId, channelSessionId, fuso: timezone, parede: wallTime, agora: now }),
  );
}

async function summaryForOneDestination(
  deps: Omit<AppointmentNoticeDeps, "origemDoDreno">,
  ctx: NoticeDestination & {
    orgId: string;
    channelSessionId: string;
    fuso: string;
    parede: ReturnType<typeof partsInTimeZone>;
    agora: Date;
  },
): Promise<AppointmentNoticeOutcome> {
  const { orgId, channelSessionId, fuso: timezone, parede: wallTime, agora: now, alvo: target, destino: destination } = ctx;
  const day = localDayISO(now, timezone);
  const { criada: created, entrega: delivery } = await deps.db.reivindicaResumo({
    organizationId: orgId,
    dia: day,
    alvo: target,
    destino: destination,
    channelSessionId,
  });
  if (!delivery) return skipped("reivindicacao_sem_linha");
  if (!created) {
    if (delivery.status !== "pendente") return skipped(`ja_resolvido:${delivery.status}`);
    if (delivery.tentativas >= ABSOLUTE_ATTEMPT_CAP) {
      return await recordPermanentDeliveryFailure(deps, orgId, delivery, "indeterminado", now);
    }
    const sinceTouch = now.getTime() - Date.parse(delivery.updated_at);
    if (sinceTouch >= 0 && sinceTouch < CLAIM_WINDOW_MS) return skipped("another round is sending the summary");
  }

  const startOfDay = instantFor({ ano: wallTime.ano, mes: wallTime.mes, dia: wallTime.dia }, timezone);
  const tomorrow = partsInTimeZone(new Date(startOfDay.getTime() + 36 * 60 * 60 * 1000), timezone);
  const endOfDay = instantFor({ ano: tomorrow.ano, mes: tomorrow.mes, dia: tomorrow.dia }, timezone);
  const [rawCalendar, buffered, mark] = await Promise.all([
    deps.db.agendaEntre(orgId, startOfDay, endOfDay),
    deps.db.represadasParaOResumo(orgId, target),
    deps.db.marcaDaOrganizacao(orgId),
  ]);

  const names = createNameCache(deps.db, orgId);
  const calendar: SummaryRow[] = await Promise.all(
    rawCalendar.map(async (a) => ({
      inicio: new Date(a.starts_at),
      cliente: await names.cliente(a.contact_id),
      servico: (await names.servico(a.event_type_id)) ?? a.title,
      profissional: await names.profissional(a.owner_user_id),
    })),
  );
  const atNight: OvernightChange[] = [];
  for (const { entrega: r, agendamento: appointment } of buffered) {
    if (!appointment || !r.evento) continue;
    atNight.push({
      evento: r.evento as OvernightChange["evento"],
      inicio: new Date(appointment.starts_at),
      cliente: await names.cliente(appointment.contact_id),
    });
  }

  const body = buildDailySummary({ marca: mark.nome, idioma: mark.idioma, fuso: timezone, dia: now, agenda: calendar, daNoite: atNight });
  const outcome = await deliverAppointmentNotice(deps, {
    orgId,
    channelSessionId,
    destino: destination,
    entrega: delivery,
    agora: now,
    body,
  });
  if (outcome.status === "ok" && buffered.length > 0) {
    try {
      await deps.db.marcaNoResumo(
        orgId,
        buffered.map((r) => r.entrega.id),
      );
    } catch (err) {
      logger.warn("[aviso-de-agendamento] represadas não marcadas como no resumo", {
        organizationId: orgId,
        causa: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return outcome;
}

function createNameCache(db: AppointmentNoticeDb, orgId: string) {
  const memo = new Map<string, Promise<string | null>>();
  const remind = (key: string, read: () => Promise<string | null>) => {
    const already = memo.get(key);
    if (already) return already;
    const p = read().catch(() => null);
    memo.set(key, p);
    return p;
  };
  return {
    cliente: (id: string | null) => (id ? remind(`c:${id}`, () => db.nomeDoContato(orgId, id)) : Promise.resolve(null)),
    servico: (id: string | null) => (id ? remind(`s:${id}`, () => db.nomeDoServico(orgId, id)) : Promise.resolve(null)),
    profissional: (id: string | null) =>
      id ? remind(`p:${id}`, () => db.nomeDoProfissional(orgId, id)) : Promise.resolve(null),
  };
}

export async function deliverAppointmentNotice(
  deps: Omit<AppointmentNoticeDeps, "origemDoDreno">,
  ctx: {
    orgId: string;
    channelSessionId: string;
    destino: string;
    entrega: AppointmentDelivery;
    agora: Date;
    body: string;
  },
): Promise<AppointmentNoticeOutcome> {
  const { orgId, channelSessionId, destino: destination, entrega: delivery, agora: now, body } = ctx;
  const attempts = delivery.tentativas + 1;

  const channel: NoticeChannel | null = await deps.db.carregaCanal(orgId, channelSessionId);
  if (!channel || channel.archived_at) return await recordPermanentDeliveryFailure(deps, orgId, delivery, "canal_arquivado", now);
  if (channel.desativado) return await recordPermanentDeliveryFailure(deps, orgId, delivery, "canal_desativado", now);
  if (!channel.aceitaMensagemLivre) return await recordPermanentDeliveryFailure(deps, orgId, delivery, "canal_nao_aceita_aviso_livre", now);
  if (channel.status !== "WORKING") {
    if (attempts >= CHANNEL_ATTEMPT_CAP) return await recordPermanentDeliveryFailure(deps, orgId, delivery, "canal_desconectado", now);
    await deps.db.atualizaEntrega(orgId, delivery.id, { tentativas: attempts, erro_codigo: "canal_desconectado" });
    return retry(new Date(now.getTime() + CHANNEL_DEFERRAL_MS), `canal ${channel.status}`);
  }

  if (!(await deps.transporte.configurado(orgId, channel))) {
    if (attempts >= SEND_ATTEMPT_CAP) return await recordPermanentDeliveryFailure(deps, orgId, delivery, "transporte_ausente", now);
    await deps.db.atualizaEntrega(orgId, delivery.id, { tentativas: attempts, erro_codigo: "transporte_ausente" });
    return retry(new Date(now.getTime() + CHANNEL_DEFERRAL_MS), "transport down");
  }

  const pacing = await deps.pacing.decide(orgId, channelSessionId, now);
  if (!pacing.liberado) {
    await deps.db.atualizaEntrega(orgId, delivery.id, {
      erro_codigo: pacing.motivo === "teto_diario" ? "teto_diario_do_numero" : null,
    });
    return retry(pacing.liberaEm, `pacing:${pacing.motivo}`);
  }

  if (await deps.db.destinoEhDaPropriaOrganizacao(orgId, destination)) {
    return await recordPermanentDeliveryFailure(deps, orgId, delivery, "destino_da_propria_organizacao", now);
  }

  const to = await deps.transporte.resolveDestino(orgId, channel, destination);
  if (!to) return await recordPermanentDeliveryFailure(deps, orgId, delivery, "destino_invalido", now);

  let externalId: string | null = null;
  try {
    externalId = (await deps.transporte.envia(orgId, channel, to, body)).externalId;
  } catch (err) {
    if (attempts >= SEND_ATTEMPT_CAP) return await recordPermanentDeliveryFailure(deps, orgId, delivery, "falha_no_envio", now);
    logger.warn("[aviso-de-agendamento] envio recusado", {
      organizationId: orgId,
      causa: err instanceof Error ? err.name : "erro",
    });
    await deps.db.atualizaEntrega(orgId, delivery.id, { tentativas: attempts, erro_codigo: "falha_no_envio" });
    return retry(new Date(now.getTime() + CHANNEL_DEFERRAL_MS), "sending refused");
  }

  await deps.db.atualizaEntrega(orgId, delivery.id, {
    status: "enviado",
    tentativas: attempts,
    erro_codigo: null,
    external_id: externalId,
    corpo_hash: createHash("sha256").update(body).digest("hex"),
    enviado_em: now.toISOString(),
  });
  try {
    await deps.pacing.registraEnvio(orgId, channelSessionId, now);
  } catch (err) {
    logger.warn("[aviso-de-agendamento] envio não contabilizado no pacing", {
      organizationId: orgId,
      channelSessionId,
      causa: err instanceof Error ? err.message : String(err),
    });
  }
  deps.audita({
    action: "calendar.whatsapp_notice_sent",
    organizationId: orgId,
    resourceId: delivery.appointment_id ?? delivery.id,
    metadata: { entrega_id: delivery.id, evento: delivery.evento, alvo: delivery.alvo, canal: channelSessionId, tentativas: attempts },
  });
  return { status: "ok", detail: `sent channel=${channelSessionId} attempts=${attempts}` };
}

export async function recordPermanentDeliveryFailure(
  deps: Pick<AppointmentNoticeDeps, "db" | "audita">,
  orgId: string,
  delivery: AppointmentDelivery,
  code: NoticeDeliveryError,
  now: Date,
  status: "falhou" | "cancelado" = "falhou",
): Promise<AppointmentNoticeOutcome> {
  await deps.db.atualizaEntrega(orgId, delivery.id, {
    status,
    tentativas: delivery.tentativas + 1,
    erro_codigo: code,
  });
  deps.audita({
    action: "calendar.whatsapp_notice_failed",
    organizationId: orgId,
    resourceId: delivery.appointment_id ?? delivery.id,
    metadata: {
      entrega_id: delivery.id,
      evento: delivery.evento,
      alvo: delivery.alvo,
      erro_codigo: code,
      destino_mascarado: mask(delivery.destino),
      quando: now.toISOString(),
    },
  });
  return skipped(`${status}:${code}`);
}


const DELIVERY_COLUMNS =
  "id, organization_id, appointment_id, evento:event_type, alvo:target, destino:destination, status, tentativas:attempts, created_at, updated_at";
const APPOINTMENT_COLUMNS =
  "id, status, starts_at, contact_id, owner_user_id, event_type_id, title, created_by_kind";

const APPT_STATUS_TO_DB: Record<string, string> = {
  pendente: "pending",
  enviado: "sent",
  falhou: "failed",
  cancelado: "cancelled",
  no_resumo: "in_summary",
  para_o_resumo: "queued_for_summary",
};
const APPT_STATUS_FROM_DB: Record<string, string> = {
  pending: "pendente",
  sent: "enviado",
  failed: "falhou",
  cancelled: "cancelado",
  in_summary: "no_resumo",
  queued_for_summary: "para_o_resumo",
};
const APPT_TARGET_TO_DB: Record<string, string> = { grupo: "group", numero: "number" };
const APPT_TARGET_FROM_DB: Record<string, string> = { group: "grupo", number: "numero" };
const APPT_ERR_TO_DB: Record<string, string> = {
  canal_arquivado: "channel_archived",
  canal_desativado: "channel_disabled",
  canal_desconectado: "channel_disconnected",
  canal_nao_aceita_aviso_livre: "channel_disallows_freeform_notices",
  destino_da_propria_organizacao: "own_organization_destination",
  destino_invalido: "invalid_destination",
  expirou: "expired",
  falha_no_envio: "send_failed",
  indeterminado: "undetermined",
  sem_endereco_publico: "no_public_address",
  teto_diario_do_numero: "number_daily_cap",
  titular_anonimizado: "data_subject_anonymized",
  transporte_ausente: "transport_missing",
};
function mapApptDeliveryFromDb(d: AppointmentDelivery | null): AppointmentDelivery | null {
  if (!d) return null;
  return {
    ...d,
    status: (APPT_STATUS_FROM_DB[d.status] ?? d.status) as AppointmentDelivery["status"],
    alvo: (APPT_TARGET_FROM_DB[d.alvo] ?? d.alvo) as AppointmentDelivery["alvo"],
  };
}
function mapApptPatchToDb(patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (k === "status" && typeof v === "string") out.status = APPT_STATUS_TO_DB[v] ?? v;
    else if (k === "tentativas") out.attempts = v;
    else if (k === "erro_codigo") out.error_code = typeof v === "string" ? (APPT_ERR_TO_DB[v] ?? v) : v;
    else if (k === "enviado_em") out.sent_at = v;
    else if (k === "corpo_hash") out.body_hash = v;
    else out[k] = v;
  }
  return out;
}

export function createSupabaseAppointmentNoticeDb(
  admin: SupabaseClient,
  ofCase: Pick<
    NoticeDb,
    "carregaCanal" | "destinoEhDaPropriaOrganizacao" | "contatoAnonimizado" | "nomeDoContato" | "marcaDaOrganizacao"
  >,
): AppointmentNoticeDb {
  async function insertDelivery(
    rowLocal: Record<string, unknown>,
    rereadBy: Record<string, string>,
  ): Promise<{ criada: boolean; entrega: AppointmentDelivery | null }> {
    const { data, error } = await admin
      .from("appointment_notice_deliveries")
      .insert(rowLocal)
      .select(DELIVERY_COLUMNS)
      .maybeSingle();
    if (!error) return { criada: true, entrega: mapApptDeliveryFromDb((data as AppointmentDelivery | null) ?? null) };
    if (error.code !== "23505") throw new Error(error.message);
    let q = admin.from("appointment_notice_deliveries").select(DELIVERY_COLUMNS);
    for (const [column, value] of Object.entries(rereadBy)) q = q.eq(column, value);
    const reread = await q.maybeSingle();
    if (reread.error) throw new Error(reread.error.message);
    return { criada: false, entrega: mapApptDeliveryFromDb((reread.data as AppointmentDelivery | null) ?? null) };
  }

  return {
    ...ofCase,

    async carregaConfig(orgId) {
      const { data, error } = await admin
        .from("appointment_notice_settings")
        .select("organization_id, usa_numero_do_aviso_de_caso:uses_case_notice_number, channel_session_id, telefone_destino:destination_phone, grupo_destino:destination_group, ligado:enabled, lembrar_antes:remind_before")
        .eq("organization_id", orgId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      const rowLocal = data as {
        organization_id: string;
        usa_numero_do_aviso_de_caso: boolean;
        channel_session_id: string | null;
        telefone_destino: string | null;
        grupo_destino: string | null;
        ligado: boolean;
        lembrar_antes: boolean | null;
      } | null;
      if (!rowLocal) return null;
      if (!rowLocal.usa_numero_do_aviso_de_caso) {
        return {
          organization_id: orgId,
          channel_session_id: rowLocal.channel_session_id,
          telefone_destino: rowLocal.telefone_destino,
          grupo_destino: rowLocal.grupo_destino,
          ligado: rowLocal.ligado,
          lembrar_antes: rowLocal.lembrar_antes === true,
        };
      }
      const caseItem = await admin
        .from("case_notice_settings")
        .select("channel_session_id, telefone_destino:destination_phone")
        .eq("organization_id", orgId)
        .maybeSingle();
      if (caseItem.error) throw new Error(caseItem.error.message);
      const ofCaseLocal = caseItem.data as { channel_session_id: string | null; telefone_destino: string | null } | null;
      return {
        organization_id: orgId,
        channel_session_id: ofCaseLocal?.channel_session_id ?? null,
        telefone_destino: ofCaseLocal?.telefone_destino ?? null,
        grupo_destino: rowLocal.grupo_destino,
        ligado: rowLocal.ligado,
        lembrar_antes: rowLocal.lembrar_antes === true,
      };
    },

    async fusoDaOrganizacao(orgId) {
      const { data } = await admin.from("organizations").select("timezone").eq("id", orgId).maybeSingle();
      return (data as { timezone?: string | null } | null)?.timezone || "America/Sao_Paulo";
    },

    async carregaAgendamento(orgId, appointmentId) {
      const { data, error } = await admin
        .from("calendar_appointments")
        .select(APPOINTMENT_COLUMNS)
        .eq("organization_id", orgId)
        .eq("id", appointmentId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as NoticeAppointment | null) ?? null;
    },

    async nomeDoServico(orgId, eventTypeId) {
      const { data } = await admin
        .from("calendar_event_types")
        .select("name")
        .eq("organization_id", orgId)
        .eq("id", eventTypeId)
        .maybeSingle();
      return (data as { name?: string | null } | null)?.name ?? null;
    },

    async nomeDoProfissional(orgId, userId) {
      const { data: member } = await admin
        .from("user_organizations")
        .select("user_id")
        .eq("organization_id", orgId)
        .eq("user_id", userId)
        .maybeSingle();
      if (!member) return null;
      const { data } = await admin.auth.admin.getUserById(userId);
      const name = data?.user?.user_metadata?.full_name;
      return typeof name === "string" && name.trim() ? name : null;
    },

    reivindicaAviso({ organizationId, eventId, appointmentId, evento: event, alvo: target, destino: destination, channelSessionId, status }) {
      const dbTarget = APPT_TARGET_TO_DB[target] ?? target;
      return insertDelivery(
        {
          organization_id: organizationId,
          kind: "notice",
          event_id: eventId,
          appointment_id: appointmentId,
          event_type: event,
          target: dbTarget,
          destination,
          channel_session_id: channelSessionId,
          status: APPT_STATUS_TO_DB[status] ?? status,
        },
        { organization_id: organizationId, event_id: eventId, target: dbTarget },
      );
    },

    reivindicaResumo({ organizationId, dia: day, alvo: target, destino: destination, channelSessionId }) {
      const dbTarget = APPT_TARGET_TO_DB[target] ?? target;
      return insertDelivery(
        {
          organization_id: organizationId,
          kind: "summary",
          day,
          target: dbTarget,
          destination,
          channel_session_id: channelSessionId,
          status: "pending",
        },
        { organization_id: organizationId, kind: "summary", day, target: dbTarget },
      );
    },

    async atualizaEntrega(orgId, deliveryId, patch) {
      const { error } = await admin
        .from("appointment_notice_deliveries")
        .update(mapApptPatchToDb(patch as Record<string, unknown>))
        .eq("organization_id", orgId)
        .eq("id", deliveryId);
      if (error) throw new Error(error.message);
    },

    async cancelaPendentesDoAgendamento(orgId, appointmentId, exceptEventId) {
      const { data, error } = await admin
        .from("appointment_notice_deliveries")
        .update({ status: "cancelled", error_code: null })
        .eq("organization_id", orgId)
        .eq("appointment_id", appointmentId)
        .in("status", ["pending", "queued_for_summary"])
        .neq("event_id", exceptEventId)
        .select("id");
      if (error) throw new Error(error.message);
      return (data ?? []).length;
    },

    async houveAvisoEnviado(orgId, appointmentId, target) {
      const dbTarget = APPT_TARGET_TO_DB[target] ?? target;
      const { data, error } = await admin
        .from("appointment_notice_deliveries")
        .select("id")
        .eq("organization_id", orgId)
        .eq("appointment_id", appointmentId)
        .eq("target", dbTarget)
        .in("status", ["sent", "in_summary"])
        .limit(1);
      if (error) throw new Error(error.message);
      return (data ?? []).length > 0;
    },

    async agendaEntre(orgId, start, end) {
      const { data, error } = await admin
        .from("calendar_appointments")
        .select(APPOINTMENT_COLUMNS)
        .eq("organization_id", orgId)
        .in("status", ["pending", "confirmed"])
        .gte("starts_at", start.toISOString())
        .lt("starts_at", end.toISOString())
        .order("starts_at", { ascending: true })
        .limit(60);
      if (error) throw new Error(error.message);
      return (data ?? []) as NoticeAppointment[];
    },

    async represadasParaOResumo(orgId, target) {
      const dbTarget = APPT_TARGET_TO_DB[target] ?? target;
      const { data, error } = await admin
        .from("appointment_notice_deliveries")
        .select(DELIVERY_COLUMNS)
        .eq("organization_id", orgId)
        .eq("kind", "notice")
        .eq("target", dbTarget)
        .eq("status", "queued_for_summary")
        .order("created_at", { ascending: true })
        .limit(30);
      if (error) throw new Error(error.message);
      const deliveries = ((data ?? []) as AppointmentDelivery[]).map((d) => mapApptDeliveryFromDb(d)!);
      const ids = [...new Set(deliveries.map((e) => e.appointment_id).filter((v): v is string => Boolean(v)))];
      const byId = new Map<string, NoticeAppointment>();
      if (ids.length > 0) {
        const appointments = await admin
          .from("calendar_appointments")
          .select(APPOINTMENT_COLUMNS)
          .eq("organization_id", orgId)
          .in("id", ids);
        if (appointments.error) throw new Error(appointments.error.message);
        for (const a of (appointments.data ?? []) as NoticeAppointment[]) byId.set(a.id, a);
      }
      return deliveries.map((delivery) => ({
        entrega: delivery,
        agendamento: delivery.appointment_id ? (byId.get(delivery.appointment_id) ?? null) : null,
      }));
    },

    async marcaNoResumo(orgId, deliveryIds) {
      if (deliveryIds.length === 0) return;
      const { error } = await admin
        .from("appointment_notice_deliveries")
        .update({ status: "in_summary" })
        .eq("organization_id", orgId)
        .eq("status", "queued_for_summary")
        .in("id", deliveryIds);
      if (error) throw new Error(error.message);
    },
  };
}
