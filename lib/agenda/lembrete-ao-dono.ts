import type { SupabaseClient } from "@supabase/supabase-js";

import { partsInTimeZone } from "@/lib/agenda/fuso";
import { TETO_ABSOLUTO_DE_TENTATIVAS, JANELA_DE_REIVINDICACAO_MS } from "@/lib/escalacao/aviso-ao-suporte";
import { logger } from "@/lib/logger";

import {
  recordPermanentDeliveryFailure,
  destinationsFor,
  isOvernight,
  deliverAppointmentNotice,
  combineOutcomes,
  type AppointmentNoticeDeps,
  type AppointmentNoticeOutcome,
  type NoticeDestination,
  type AppointmentDelivery,
} from "./aviso-de-agendamento";
import {
  ownerReminderStepNow,
  waitForLink,
  meetingLink,
  type AlreadyClaimedReminder,
} from "./degraus-do-lembrete";
import { buildOwnerReminder } from "./texto-do-aviso-de-agendamento";
import type { AppointmentDeliveryTarget } from "./vocabulario-do-aviso-de-agendamento";

const HORIZON_MS = 43_200 * 60_000;
const LIMIT_PER_RUN = 100;

export interface ReminderAppointment {
  id: string;
  starts_at: string;
  created_at: string | null;
  starts_at_marked_at: string | null;
  contact_id: string | null;
  event_type_id: string | null;
  title: string | null;
  location_kind: string | null;
  meeting_state: string | null;
  meeting_url: string | null;
  degraus: number[];
}

export interface OwnerReminderDb {
  compromissosALembrar(orgId: string, now: Date, until: Date): Promise<ReminderAppointment[]>;
  lembretesDoCompromisso(orgId: string, appointmentId: string, target: AppointmentDeliveryTarget): Promise<AlreadyClaimedReminder[]>;
  reivindicaLembrete(entry: {
    organizationId: string;
    appointmentId: string;
    alvo: AppointmentDeliveryTarget;
    destino: string;
    channelSessionId: string;
    degrau: number;
    inicio: string;
  }): Promise<{ criada: boolean; entrega: AppointmentDelivery | null }>;
  cancelaLembretesOrfaos(orgId: string): Promise<number>;
}

const skipped = (detail: string): AppointmentNoticeOutcome => ({ status: "skipped", detail });

export async function applyOwnerReminders(
  deps: Omit<AppointmentNoticeDeps, "origemDoDreno">,
  db: OwnerReminderDb,
  orgId: string,
): Promise<{ enviados: number; desfechos: Record<string, number> }> {
  const outcomes: Record<string, number> = {};
  const count = (key: string) => {
    outcomes[key] = (outcomes[key] ?? 0) + 1;
  };
  let sent = 0;

  const cfg = await deps.db.carregaConfig(orgId);
  const destinations = cfg ? destinationsFor(cfg) : [];
  if (!cfg || !cfg.ligado || cfg.lembrar_antes !== true || !cfg.channel_session_id || destinations.length === 0) {
    count("sem_configuracao");
    return { enviados: sent, desfechos: outcomes };
  }
  const channelSessionId = cfg.channel_session_id;

  const orphans = await db.cancelaLembretesOrfaos(orgId);
  if (orphans > 0) outcomes.cancelados_por_mudanca = orphans;

  const now = deps.clock();
  const timezone = await deps.db.fusoDaOrganizacao(orgId);
  if (isOvernight(partsInTimeZone(now, timezone).hora)) {
    count("madrugada");
    return { enviados: sent, desfechos: outcomes };
  }

  const appointments = await db.compromissosALembrar(orgId, now, new Date(now.getTime() + HORIZON_MS));
  for (const c of appointments.slice(0, LIMIT_PER_RUN)) {
    const starts = new Date(c.starts_at);
    const bookedAt = c.starts_at_marked_at ? new Date(c.starts_at_marked_at) : c.created_at ? new Date(c.created_at) : null;
    const link = meetingLink(c);

    const byDestination: Array<{ alvo: AppointmentDeliveryTarget; desfecho: AppointmentNoticeOutcome }> = [];
    for (const d of destinations) {
      try {
        const outcome = await remindOneDestination(deps, db, {
          ...d,
          orgId,
          channelSessionId,
          fuso: timezone,
          agora: now,
          compromisso: c,
          comeca: starts,
          marcadoEm: bookedAt,
          link,
        });
        byDestination.push({ alvo: d.alvo, desfecho: outcome });
      } catch (err) {
        logger.warn("[lembrete-ao-dono] destino falhou", {
          organizationId: orgId,
          alvo: d.alvo,
          causa: err instanceof Error ? err.name : "erro",
        });
        byDestination.push({ alvo: d.alvo, desfecho: skipped("erro_no_destino") });
      }
    }
    if (byDestination.length === 0) continue;
    const together = combineOutcomes(byDestination);
    if (together.status === "ok") sent += 1;
    count(`${together.status}:${(together.detail ?? "").split(/[:| ]/)[0]}`);
  }
  return { enviados: sent, desfechos: outcomes };
}

async function remindOneDestination(
  deps: Omit<AppointmentNoticeDeps, "origemDoDreno">,
  db: OwnerReminderDb,
  ctx: NoticeDestination & {
    orgId: string;
    channelSessionId: string;
    fuso: string;
    agora: Date;
    compromisso: ReminderAppointment;
    comeca: Date;
    marcadoEm: Date | null;
    link: ReturnType<typeof meetingLink>;
  },
): Promise<AppointmentNoticeOutcome> {
  const { orgId, channelSessionId, fuso: timezone, agora: now, compromisso: c, comeca: starts, marcadoEm: bookedAt, link, alvo: target, destino: destination } = ctx;

  const already = await db.lembretesDoCompromisso(orgId, c.id, target);
  const step = ownerReminderStepNow({ agora: now, comeca: starts, degraus: c.degraus, marcadoEm: bookedAt, jaReivindicados: already });
  if (step === null) return skipped("ainda_nao");
  const resolved = already.find(
    (r) => r.degrau === step && Date.parse(r.inicio) === starts.getTime() && r.status !== "pendente",
  );
  if (resolved) return skipped(`ja_resolvido:${resolved.status}`);
  if (waitForLink(link, starts, now)) return skipped("link_da_reuniao_pendente");

  const { criada: created, entrega: delivery } = await db.reivindicaLembrete({
    organizationId: orgId,
    appointmentId: c.id,
    alvo: target,
    destino: destination,
    channelSessionId,
    degrau: step,
    inicio: starts.toISOString(),
  });
  if (!delivery) return skipped("reivindicacao_sem_linha");
  if (!created) {
    if (delivery.status !== "pendente") return skipped(`ja_resolvido:${delivery.status}`);
    if (delivery.tentativas >= TETO_ABSOLUTO_DE_TENTATIVAS) return await recordPermanentDeliveryFailure(deps, orgId, delivery, "indeterminado", now);
    const sinceTouch = now.getTime() - Date.parse(delivery.updated_at);
    if (sinceTouch >= 0 && sinceTouch < JANELA_DE_REIVINDICACAO_MS) return skipped("another round is sending this reminder");
  }

  if (c.contact_id && (await deps.db.contatoAnonimizado(orgId, c.contact_id))) {
    await deps.db.atualizaEntrega(orgId, delivery.id, { status: "cancelado", erro_codigo: "titular_anonimizado" });
    return skipped("titular_anonimizado");
  }

  const mark = await deps.db.marcaDaOrganizacao(orgId);
  const [customer, service] = await Promise.all([
    c.contact_id ? deps.db.nomeDoContato(orgId, c.contact_id) : Promise.resolve(null),
    c.event_type_id ? deps.db.nomeDoServico(orgId, c.event_type_id) : Promise.resolve(null),
  ]);
  const body = buildOwnerReminder({
    marca: mark.nome,
    idioma: mark.idioma,
    cliente: customer,
    servico: service ?? c.title,
    inicio: starts,
    fuso: timezone,
    degrauMin: step,
    link: link.url,
    linkPendente: link.estado === "pendente",
  });
  return await deliverAppointmentNotice(deps, { orgId, channelSessionId, destino: destination, entrega: delivery, agora: now, body });
}


const DELIVERY_COLUMNS =
  "id, organization_id, appointment_id, evento, alvo, destino, status, tentativas, created_at, updated_at";

interface ReminderType {
  reminder_enabled: boolean;
  reminder_minutes_before: number | null;
  reminder_extra_offsets_minutes: number[] | null;
}

export function createSupabaseOwnerReminderDb(admin: SupabaseClient): OwnerReminderDb {
  return {
    async compromissosALembrar(orgId, now, until) {
      const { data, error } = await admin
        .from("calendar_appointments")
        .select(
          "id, starts_at, created_at, starts_at_marked_at, contact_id, event_type_id, title, location_kind, meeting_state, meeting_url, " +
            "calendar_event_types!inner(reminder_enabled, reminder_minutes_before, reminder_extra_offsets_minutes)",
        )
        .eq("organization_id", orgId)
        .eq("status", "confirmed")
        .eq("calendar_event_types.reminder_enabled", true)
        .gt("starts_at", now.toISOString())
        .lte("starts_at", until.toISOString())
        .order("starts_at", { ascending: true })
        .limit(LIMIT_PER_RUN);
      if (error) throw new Error(error.message);
      return ((data ?? []) as unknown as Array<Record<string, unknown>>).map((l) => {
        const raw = l.calendar_event_types as ReminderType | ReminderType[] | null;
        const type = Array.isArray(raw) ? (raw[0] ?? null) : raw;
        const steps = [type?.reminder_minutes_before ?? null, ...(type?.reminder_extra_offsets_minutes ?? [])].filter(
          (d): d is number => typeof d === "number",
        );
        return {
          id: l.id as string,
          starts_at: l.starts_at as string,
          created_at: (l.created_at as string | null) ?? null,
          starts_at_marked_at: (l.starts_at_marked_at as string | null) ?? null,
          contact_id: (l.contact_id as string | null) ?? null,
          event_type_id: (l.event_type_id as string | null) ?? null,
          title: (l.title as string | null) ?? null,
          location_kind: (l.location_kind as string | null) ?? null,
          meeting_state: (l.meeting_state as string | null) ?? null,
          meeting_url: (l.meeting_url as string | null) ?? null,
          degraus: steps,
        };
      });
    },

    async lembretesDoCompromisso(orgId, appointmentId, target) {
      const { data, error } = await admin
        .from("entregas_de_aviso_de_agendamento")
        .select("degrau_minutos, inicio_lembrado, status, enviado_em")
        .eq("organization_id", orgId)
        .eq("tipo", "lembrete")
        .eq("appointment_id", appointmentId)
        .eq("alvo", target);
      if (error) throw new Error(error.message);
      return ((data ?? []) as Array<{
        degrau_minutos: number;
        inicio_lembrado: string;
        status: string;
        enviado_em: string | null;
      }>).map((r) => ({ degrau: r.degrau_minutos, inicio: r.inicio_lembrado, status: r.status, enviadoEm: r.enviado_em }));
    },

    async reivindicaLembrete({ organizationId, appointmentId, alvo: target, destino: destination, channelSessionId, degrau: step, inicio: start }) {
      const { data, error } = await admin
        .from("entregas_de_aviso_de_agendamento")
        .insert({
          organization_id: organizationId,
          tipo: "lembrete",
          appointment_id: appointmentId,
          alvo: target,
          destino: destination,
          channel_session_id: channelSessionId,
          degrau_minutos: step,
          inicio_lembrado: start,
          status: "pendente",
        })
        .select(DELIVERY_COLUMNS)
        .maybeSingle();
      if (!error) return { criada: true, entrega: (data as AppointmentDelivery | null) ?? null };
      if (error.code !== "23505") throw new Error(error.message);
      const reread = await admin
        .from("entregas_de_aviso_de_agendamento")
        .select(DELIVERY_COLUMNS)
        .eq("organization_id", organizationId)
        .eq("tipo", "lembrete")
        .eq("appointment_id", appointmentId)
        .eq("alvo", target)
        .eq("degrau_minutos", step)
        .eq("inicio_lembrado", start)
        .maybeSingle();
      if (reread.error) throw new Error(reread.error.message);
      return { criada: false, entrega: (reread.data as AppointmentDelivery | null) ?? null };
    },

    async cancelaLembretesOrfaos(orgId) {
      const { data, error } = await admin
        .from("entregas_de_aviso_de_agendamento")
        .select("id, inicio_lembrado, calendar_appointments!inner(status, starts_at)")
        .eq("organization_id", orgId)
        .eq("tipo", "lembrete")
        .eq("status", "pendente")
        .limit(200);
      if (error) throw new Error(error.message);
      const orphans = ((data ?? []) as unknown as Array<{
        id: string;
        inicio_lembrado: string;
        calendar_appointments: { status: string; starts_at: string } | Array<{ status: string; starts_at: string }>;
      }>)
        .filter((e) => {
          const a = Array.isArray(e.calendar_appointments) ? e.calendar_appointments[0] : e.calendar_appointments;
          return !a || a.status !== "confirmed" || Date.parse(a.starts_at) !== Date.parse(e.inicio_lembrado);
        })
        .map((e) => e.id);
      if (orphans.length === 0) return 0;
      const upd = await admin
        .from("entregas_de_aviso_de_agendamento")
        .update({ status: "cancelado", erro_codigo: null })
        .eq("organization_id", orgId)
        .eq("status", "pendente")
        .in("id", orphans)
        .select("id");
      if (upd.error) throw new Error(upd.error.message);
      return (upd.data ?? []).length;
    },
  };
}
