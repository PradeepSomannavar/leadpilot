import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { createChannelPacing } from "@/lib/agent-engine/pacing/ledger-supabase";
import { beginServiceAtOrigin } from "@/lib/customer-service/source";
import { isOutsideBoundary } from "@/lib/customer-service/fronteira-server";
import { audit } from "@/lib/audit";
import { sendOutcome, type SentMessage } from "@/lib/automation/send-outcome";
import { checkContactGuards } from "@/lib/automation/contact-guard";
import { deferUntilWindowOpens } from "@/lib/automation/channel-window";
import { spaceOutSend } from "@/lib/automation/throttle";
import { isPersonalContact } from "@/lib/contacts/personal-contact";
import { isModuleEnabled, isModuleEnabledWithMemo } from "@/lib/installation/modules";
import { logger } from "@/lib/logger";
import { isOperating } from "@/lib/organization/operante";
import type { ScheduleWindow } from "@/lib/schemas/routing";
import { createAdminClient } from "@/lib/supabase/admin";

import type {
  WaitlistConfig,
  WaitlistEntry,
  WaitlistService,
} from "./waitlist";
import { waitlistConfigSchema, waitlistWindowsSchema } from "./waitlist";
import {
  offerOpenSlot,
  declineWaitlistOffer,
  expireOffers,
  type CurrentOffer,
  type WaitlistOfferPort,
  type OfferResult,
} from "./waitlist-offer";

type SB = SupabaseClient;

const QUEUE_LIMIT = 200;

const SCAN_LIMIT = 500;

const MODULE = "lista_de_espera" as const;

function dateOrNull(v: unknown): Date | null {
  if (typeof v !== "string") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function readWindows(raw: unknown): ScheduleWindow[] | null {
  const read = waitlistWindowsSchema.safeParse(raw);
  return read.success ? read.data : null;
}

function readEnrollment(row: Record<string, unknown>): WaitlistEntry | null {
  const id = typeof row.id === "string" ? row.id : null;
  const contactId = typeof row.contact_id === "string" ? row.contact_id : null;
  const eventTypeId = typeof row.event_type_id === "string" ? row.event_type_id : null;
  const createdAt = dateOrNull(row.created_at);
  const windows = readWindows(row.windows ?? row.janelas);
  if (!id || !contactId || !eventTypeId || !createdAt) return null;
  if (!windows) {
    logger.warn("[encaixe] inscrição com janelas ilegíveis fora da fila", { espera_id: id });
    return null;
  }
  return {
    id,
    contactId,
    eventTypeId,
    ownerUserId: typeof row.owner_user_id === "string" ? row.owner_user_id : null,
    janelas: windows,
    antecedenciaMinimaHoras: Number(row.minimum_notice_hours ?? row.antecedencia_minima_horas ?? 0),
    validoAte: dateOrNull(row.valid_until ?? row.valido_ate),
    urgencia: Number(row.urgency ?? row.urgencia ?? 0),
    createdAt,
    vagaRecusadaInicio: dateOrNull(row.declined_slot_starts_at ?? row.vaga_recusada_inicio),
  };
}

const ENROLLMENT_COLUMNS =
  "id, contact_id, event_type_id, owner_user_id, windows, minimum_notice_hours, valid_until, urgency, declined_slot_starts_at, created_at";

export async function waitlistConfig(
  admin: SB,
  organizationId: string,
): Promise<WaitlistConfig | null> {
  const { data, error } = await admin
    .from("organizations")
    .select("settings, status")
    .eq("id", organizationId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const row = data as { settings?: Record<string, unknown> | null; status?: string } | null;
  if (!isOperating(row?.status)) return null;
  const config = waitlistConfigSchema.safeParse(row?.settings?.lista_de_espera);
  return config.success && config.data.ativa ? config.data : null;
}

async function noticeChannel(admin: SB, organizationId: string, contactIdLocal: string): Promise<string | null> {
  const { data: contact, error } = await admin
    .from("contacts")
    .select("id, is_blocked, is_anonymized, is_personal, phone_number, consent")
    .eq("organization_id", organizationId)
    .eq("id", contactIdLocal)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const row = contact as ({ is_anonymized?: boolean; is_personal?: boolean } & Record<string, unknown>) | null;
  if (!row || row.is_anonymized || isPersonalContact(row)) return null;
  if (!checkContactGuards({ context: { contact: row } }).ok) return null;

  const { data: conversations, error: conversationError } = await admin
    .from("conversations")
    .select("channel_session_id")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactIdLocal)
    .eq("is_group", false)
    .not("channel_session_id", "is", null)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(1);
  if (conversationError) throw new Error(conversationError.message);
  const session = (conversations as Array<{ channel_session_id?: string | null }> | null)?.[0]?.channel_session_id;
  return session ?? null;
}

export function supabasePort(admin: SB): WaitlistOfferPort {
  async function currentRevision(organizationId: string, id: string, status: string) {
    const { data, error } = await admin
      .from("calendar_appointments")
      .select("revision, status")
      .eq("organization_id", organizationId)
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const row = data as { revision?: unknown; status?: unknown } | null;
    if (!row) return null;
    if (String(row.status) !== status) return null;
    return Number(row.revision);
  }

  return {
    config: (organizationId) => waitlistConfig(admin, organizationId),

    async vaga(organizationId, appointmentId) {
      const { data, error } = await admin
        .from("calendar_appointments")
        .select("id, starts_at, ends_at, owner_user_id, time_zone, status")
        .eq("organization_id", organizationId)
        .eq("id", appointmentId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      const row = data as Record<string, unknown> | null;
      if (!row) return null;
      if (String(row.status) !== "cancelled") return null;
      const startsAt = dateOrNull(row.starts_at);
      const endsAt = dateOrNull(row.ends_at);
      if (!startsAt || !endsAt || !row.id) return null;
      return {
        appointmentId: String(row.id),
        startsAt,
        endsAt,
        ownerUserId: typeof row.owner_user_id === "string" ? row.owner_user_id : null,
        timeZone: typeof row.time_zone === "string" ? row.time_zone : "Asia/Kolkata",
      };
    },

    async fila(organizationId) {
      const { data, error } = await admin
        .from("calendar_waitlist")
        .select(ENROLLMENT_COLUMNS)
        .eq("organization_id", organizationId)
        .eq("status", "waiting")
        .is("removed_from_waitlist_at", null)
        .order("urgency", { ascending: false })
        .order("created_at", { ascending: true })
        .limit(QUEUE_LIMIT);
      if (error) throw new Error(error.message);
      const read: WaitlistEntry[] = [];
      for (const row of (data ?? []) as Record<string, unknown>[]) {
        const enrollment = readEnrollment(row);
        if (enrollment) read.push(enrollment);
      }
      if (read.length === 0) return [];
      const { data: contacts, error: contactsError } = await admin
        .from("contacts")
        .select("id")
        .eq("organization_id", organizationId)
        .in("id", [...new Set(read.map((i) => i.contactId))])
        .eq("is_blocked", false)
        .eq("is_anonymized", false);
      if (contactsError) throw new Error(contactsError.message);
      const available = new Set(((contacts ?? []) as Array<{ id: string }>).map((c) => c.id));
      return read.filter((i) => available.has(i.contactId));
    },

    async servico(organizationId, eventTypeId) {
      const { data, error } = await admin
        .from("calendar_event_types")
        .select("id, name, duration_minutes, minimum_notice_minutes, is_active")
        .eq("organization_id", organizationId)
        .eq("id", eventTypeId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      const row = data as Record<string, unknown> | null;
      if (!row || row.is_active === false) return null;
      const service: WaitlistService = {
        eventTypeId: String(row.id),
        nome: String(row.name ?? "atendimento"),
        duracaoMinutos: Number(row.duration_minutes ?? 30),
        avisoMinimoMinutos: Number(row.minimum_notice_minutes ?? 0),
      };
      return service;
    },

    async podeAvisar(organizationId, contactIdLocal) {
      const session = await noticeChannel(admin, organizationId, contactIdLocal);
      if (!session) return false;
      if (await deferUntilWindowOpens(admin, organizationId, session)) return false;
      const pacing = await (await createChannelPacing(admin)).decide(organizationId, session, new Date());
      return pacing.liberado || pacing.motivo === "espacamento";
    },

    async ofertar(request) {
      const { data, error } = await admin.rpc("fn_waitlist_make_offer", {
        p_org: request.organizationId,
        p_espera: request.esperaId,
        p_inicio: request.inicio.toISOString(),
        p_fim: request.fim.toISOString(),
        p_fuso: request.fuso,
        p_owner: request.ownerUserId,
        p_vaga_fim: request.vagaFim.toISOString(),
        p_expira: request.expiraEm.toISOString(),
      });
      if (error) throw new Error(error.message);
      const r = data as { ok?: boolean; compromisso_id?: string; motivo?: string };
      if (r.ok && r.compromisso_id) return { ok: true, compromissoId: r.compromisso_id };
      const reason = r.motivo;
      if (reason === "inscricao_mudou" || reason === "contato_indisponivel" || reason === "vaga_ja_ocupada") {
        return { ok: false, motivo: reason };
      }
      return { ok: false, motivo: "servico_indisponivel" };
    },

    async avisar(organizationId, contactIdLocal, text) {
      try {
        const session = await noticeChannel(admin, organizationId, contactIdLocal);
        if (!session) return false;
        await spaceOutSend(session);
        const boundary = await beginServiceAtOrigin(admin, organizationId, contactIdLocal, session);
        const message = await sendMessageHandler(
          admin,
          {
            organization_id: organizationId,
            serviceBoundary: boundary,
            proactiveContext: { organizationId, contactId: contactIdLocal, escolhaNoEnvio: "enviar" },
            actor: { type: "webhook_source", id: MODULE },
            requestId: `lista-de-espera:${randomUUID()}`,
          },
          { conversation_id: boundary.conversation_id, type: "text", body: text },
        );
        const left = sendOutcome(MODULE, message as unknown as SentMessage).status !== "failed";
        if (left) await (await createChannelPacing(admin)).registraEnvio(organizationId, session, new Date());
        return left;
      } catch (errorLocal) {
        logger.warn("[encaixe] o aviso da vaga não saiu", {
          organization_id: organizationId,
          contact_id: contactIdLocal,
          error: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
        });
        return false;
      }
    },

    async oferta(organizationId, waitId) {
      const { data, error } = await admin
        .from("calendar_waitlist")
        .select("id, contact_id, status, offered_appointment_id, offer_expires_at, offered_slot_ends_at")
        .eq("organization_id", organizationId)
        .eq("id", waitId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      const row = data as Record<string, unknown> | null;
      if (!row || String(row.status) !== "offered") return null;
      return offerWithAppointment(admin, organizationId, row);
    },

    async ofertasVencidas(organizationId, now) {
      const { data, error } = await admin
        .from("calendar_waitlist")
        .select("id, contact_id, offered_appointment_id, offer_expires_at, offered_slot_ends_at")
        .eq("organization_id", organizationId)
        .eq("status", "offered")
        .lte("offer_expires_at", now.toISOString())
        .order("offer_expires_at", { ascending: true })
        .limit(QUEUE_LIMIT);
      if (error) throw new Error(error.message);
      const expired: CurrentOffer[] = [];
      for (const row of (data ?? []) as Record<string, unknown>[]) {
        const offer = await offerWithAppointment(admin, organizationId, row);
        if (offer) expired.push(offer);
        else await this.situar(organizationId, String(row.id), "waiting");
      }
      return expired;
    },

    async soltar(organizationId, appointmentIdLocal, reason) {
      const revision = await currentRevision(organizationId, appointmentIdLocal, "pending");
      if (revision === null) return;
      const { error } = await admin.rpc("fn_appointment_change", {
        p_org: organizationId,
        p_id: appointmentIdLocal,
        p_revision: revision,
        p_patch: { status: "cancelled", cancellation_reason: reason },
      });
      if (error) throw new Error(error.message);
    },

    async situar(organizationId, waitId, statusLocal, slotRefused) {
      const { error } = await admin
        .from("calendar_waitlist")
        .update({
          status: statusLocal,
          updated_at: new Date().toISOString(),
          ...(statusLocal === "waiting"
            ? { offered_appointment_id: null, offer_expires_at: null, offered_slot_ends_at: null, offered_at: null }
            : {}),
          ...(slotRefused ? { declined_slot_starts_at: slotRefused.toISOString() } : {}),
        })
        .eq("organization_id", organizationId)
        .eq("id", waitId);
      if (error) throw new Error(error.message);
    },
  };
}

async function offerWithAppointment(
  admin: SB,
  organizationId: string,
  row: Record<string, unknown>,
): Promise<CurrentOffer | null> {
  const appointmentIdLocal = typeof (row.offered_appointment_id ?? row.oferta_appointment_id) === "string"
    ? String(row.offered_appointment_id ?? row.oferta_appointment_id)
    : null;
  const contactIdLocal = typeof row.contact_id === "string" ? row.contact_id : null;
  const expiresAt = dateOrNull(row.offer_expires_at ?? row.oferta_expira_em);
  const slotEnd = dateOrNull(row.offered_slot_ends_at ?? row.oferta_vaga_fim);
  if (!appointmentIdLocal || !contactIdLocal || !expiresAt || !slotEnd) return null;

  const { data, error } = await admin
    .from("calendar_appointments")
    .select("id, starts_at, ends_at, owner_user_id, time_zone, status")
    .eq("organization_id", organizationId)
    .eq("id", appointmentIdLocal)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const appointment = data as Record<string, unknown> | null;
  const startsAt = dateOrNull(appointment?.starts_at);
  const endsAt = dateOrNull(appointment?.ends_at);
  if (!appointment || !startsAt || !endsAt) return null;

  const { data: contact, error: contactError } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("id", contactIdLocal)
    .eq("is_blocked", false)
    .eq("is_anonymized", false)
    .maybeSingle();
  if (contactError) throw new Error(contactError.message);

  return {
    esperaId: String(row.id),
    contatoId: contactIdLocal,
    compromissoId: appointmentIdLocal,
    compromissoStatus: String(appointment.status),
    contatoDisponivel: contact !== null,
    expiraEm: expiresAt,
    vagaFim: slotEnd,
    startsAt,
    endsAt,
    ownerUserId: typeof appointment.owner_user_id === "string" ? appointment.owner_user_id : null,
    timeZone: typeof appointment.time_zone === "string" ? appointment.time_zone : "Asia/Kolkata",
  };
}

export interface RequestedWaitlistEntry {
  organizationId: string;
  contactId: string;
  eventTypeId: string;
  ownerUserId?: string | null;
  janelas?: ScheduleWindow[];
  antecedenciaMinimaHoras?: number;
  validoAte?: Date | null;
  urgencia?: number;
  observacoes?: string | null;
  consentimentoEm: Date;
  consentimentoOrigem: "tela" | "agente" | "contato";
  createdByKind: "user" | "ai" | "system" | "contact";
  createdByUserId?: string | null;
}

export type WaitlistEnrollmentResult =
  | { inscrito: true; esperaId: string; jaEstava: boolean }
  | { inscrito: false; motivo: "contato_sem_servico" };

export async function joinWaitlist(
  supabase: SB,
  request: RequestedWaitlistEntry,
): Promise<WaitlistEnrollmentResult> {
  const consentSourceMap = { tela: "ui", agente: "agent", contato: "contact" } as const;
  const windows = Array.isArray(request.janelas) ? request.janelas : [];
  const { data, error } = await supabase
    .from("calendar_waitlist")
    .insert({
      organization_id: request.organizationId,
      contact_id: request.contactId,
      event_type_id: request.eventTypeId,
      owner_user_id: request.ownerUserId ?? null,
      windows,
      minimum_notice_hours: request.antecedenciaMinimaHoras ?? 0,
      valid_until: request.validoAte ? request.validoAte.toISOString() : null,
      urgency: request.urgencia ?? 0,
      notes: request.observacoes ?? null,
      consented_at: request.consentimentoEm.toISOString(),
      consent_source: consentSourceMap[request.consentimentoOrigem],
      created_by_kind: request.createdByKind,
      created_by_user_id: request.createdByUserId ?? null,
    })
    .select("id")
    .maybeSingle();

  if (error) {
    if (error.code !== "23505") throw new Error(error.message);
    const { data: existing, error: readError } = await supabase
      .from("calendar_waitlist")
      .select("id")
      .eq("organization_id", request.organizationId)
      .eq("contact_id", request.contactId)
      .eq("event_type_id", request.eventTypeId)
      .in("status", ["waiting", "offered"])
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    const row = existing as { id?: unknown } | null;
    if (!row?.id) return { inscrito: false, motivo: "contato_sem_servico" };
    return { inscrito: true, esperaId: String(row.id), jaEstava: true };
  }

  const row = data as { id?: unknown } | null;
  if (!row?.id) return { inscrito: false, motivo: "contato_sem_servico" };
  return { inscrito: true, esperaId: String(row.id), jaEstava: false };
}

export async function afterSlotReleased(entry: {
  organizationId: string;
  appointmentId: string;
  agora: Date;
}): Promise<OfferResult | { ofertada: false; motivo: "erro" }> {
  try {
    const admin = createAdminClient();
    if (!(await isModuleEnabledWithMemo(admin, MODULE))) return { ofertada: false, motivo: "desligada" };
    return await isOutsideBoundary(async () => {
      const port = supabasePort(admin);
      const { data, error } = await admin
        .from("calendar_waitlist")
        .select("id")
        .eq("organization_id", entry.organizationId)
        .eq("offered_appointment_id", entry.appointmentId)
        .eq("status", "offered")
        .maybeSingle();
      if (error) throw new Error(error.message);
      const owner = data as { id?: unknown } | null;
      if (owner?.id) {
        const refusal = await declineWaitlistOffer(port, {
          organizationId: entry.organizationId,
          esperaId: String(owner.id),
          definitivo: false,
          agora: entry.agora,
        });
        return refusal.proximo ?? { ofertada: false, motivo: "sem_candidato" };
      }
      return await offerOpenSlot(port, entry);
    });
  } catch (errorLocal) {
    logger.warn("[encaixe] a vaga abriu e o encaixe falhou", {
      organizationId: entry.organizationId,
      appointmentId: entry.appointmentId,
      error: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    });
    return { ofertada: false, motivo: "erro" };
  }
}

export async function closeConfirmedWaitlistOffer(entry: {
  organizationId: string;
  appointmentId: string;
}): Promise<void> {
  try {
    const admin = createAdminClient();
    if (!(await isModuleEnabledWithMemo(admin, MODULE))) return;
    const { error } = await admin
      .from("calendar_waitlist")
      .update({ status: "booked", updated_at: new Date().toISOString() })
      .eq("organization_id", entry.organizationId)
      .eq("offered_appointment_id", entry.appointmentId)
      .eq("status", "offered");
    if (error) throw new Error(error.message);
  } catch (errorLocal) {
    logger.warn("[encaixe] confirmar o compromisso não fechou a inscrição", {
      organizationId: entry.organizationId,
      appointmentId: entry.appointmentId,
      error: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    });
  }
}

export async function sweepExpiredOffers(
  admin: SB,
  entry: { agora: Date },
): Promise<{ organizacoes: number; vencidas: number; reoferecidas: number }> {
  const zero = { organizacoes: 0, vencidas: 0, reoferecidas: 0 };
  try {
    if (!(await isModuleEnabled(admin, MODULE))) return zero;
    const { data, error } = await admin
      .from("calendar_waitlist")
      .select("organization_id")
      .eq("status", "offered")
      .lte("offer_expires_at", entry.agora.toISOString())
      .limit(SCAN_LIMIT);
    if (error) throw new Error(error.message);
    const organizations = [
      ...new Set(
        ((data ?? []) as Array<{ organization_id?: unknown }>)
          .map((l) => (typeof l.organization_id === "string" ? l.organization_id : null))
          .filter((id): id is string => id !== null),
      ),
    ];
    let expired = 0;
    let reoffered = 0;
    await isOutsideBoundary(async () => {
      for (const organizationId of organizations) {
        const r = await expireOffers(supabasePort(admin), { organizationId, agora: entry.agora });
        expired += r.vencidas;
        reoffered += r.reoferecidas;
      }
    });
    if (expired > 0) {
      await audit({
        action: "calendar.waitlist_offer_expired",
        resourceType: "calendar_waitlist",
        metadata: { vencidas: expired, reoferecidas: reoffered, organizacoes: organizations.length },
      });
    }
    return { organizacoes: organizations.length, vencidas: expired, reoferecidas: reoffered };
  } catch (errorLocal) {
    logger.warn("[encaixe] a varredura de ofertas vencidas falhou", {
      error: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    });
    return zero;
  }
}
