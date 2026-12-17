import type { SupabaseClient } from "@supabase/supabase-js";
import type { Queryable } from "@/lib/agent-engine/queue/queue";
import { calendarSettingsSchema } from "@/lib/schemas/settings";
import { logger } from "@/lib/logger";
import { IDS_PER_BATCH } from "@/lib/supabase/in-batches";

export interface ProtectedAppointment {
  id: string;
  contact_id: string | null;
  revision: number;
  starts_at: string;
  ends_at: string;
  status: string;
}
export type CalendarProtection = {
  adiar: boolean;
  motivo:
    | "sem_compromisso"
    | "agendado"
    | "em_atendimento"
    | "presenca_pendente"
    | "presenca_vencida"
    | "leitura_indisponivel";
  appointment_id: string | null;
  reavaliar_em: string | null;
};
export function calendarProtection(
  appointmentsLocal: ProtectedAppointment[],
  settings: unknown,
  now: Date,
): CalendarProtection {
  const config = calendarSettingsSchema.parse(settings);
  const nowMs = now.getTime();
  const live = appointmentsLocal.filter((a) => a.status === "pending" || a.status === "confirmed");
  let expired: ProtectedAppointment | undefined;
  for (const a of live.sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))) {
    const start = Date.parse(a.starts_at),
      end = Date.parse(a.ends_at);
    const horizon = end + config.unknown_protection_minutes * 60_000;
    if (nowMs >= horizon) {
      expired ??= a;
      continue;
    }
    return {
      adiar: true,
      motivo:
        nowMs < start ? "agendado" : nowMs < end ? "em_atendimento" : "presenca_pendente",
      appointment_id: a.id,
      reavaliar_em: new Date(
        Math.min(horizon, Math.max(nowMs + 60_000, nowMs < start ? start : end)),
      ).toISOString(),
    };
  }
  return {
    adiar: false,
    motivo: expired ? "presenca_vencida" : "sem_compromisso",
    appointment_id: expired?.id ?? null,
    reavaliar_em: null,
  };
}
function unavailable(now: Date): CalendarProtection {
  return {
    adiar: true,
    motivo: "leitura_indisponivel",
    appointment_id: null,
    reavaliar_em: new Date(now.getTime() + 60_000).toISOString(),
  };
}
function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return String(error);
}
function unavailableNotice(context?: Record<string, unknown>): void {
  if (context) logger.warn("[agenda] proteção indisponível; cobrança adiada", context);
  else logger.warn("[agenda] proteção indisponível; cobrança adiada");
}

const CONTACTS_PER_BATCH = IDS_PER_BATCH;

const PARALLEL_BATCHES = 4;

type BatchReading = { ok: true; compromissos: ProtectedAppointment[] } | { ok: false };

async function batchAppointments(
  db: SupabaseClient,
  org: string,
  contacts: string[],
): Promise<ProtectedAppointment[]> {
  const appointments: ProtectedAppointment[] = [];
  let after: string | undefined;
  for (;;) {
    let query = db
      .from("calendar_appointments")
      .select("id,contact_id,revision,starts_at,ends_at,status")
      .eq("organization_id", org)
      .in("contact_id", contacts)
      .in("status", ["pending", "confirmed"])
      .order("id", { ascending: true })
      .limit(500);
    if (after) query = query.gt("id", after);
    const page = await query;
    if (page.error) throw page.error;
    if (!page.data?.length) break;
    const last = page.data[page.data.length - 1]!.id;
    if (after && last <= after) throw new Error("agenda_page_did_not_advance");
    appointments.push(...page.data);
    after = last;
  }
  return appointments;
}

export async function calendarProtectionSupabase(
  db: SupabaseClient,
  org: string,
  contacts: string[],
  now = new Date(),
): Promise<Map<string, CalendarProtection>> {
  if (!contacts.length) return new Map();
  const unique = [...new Set(contacts)];
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += CONTACTS_PER_BATCH) {
    batches.push(unique.slice(i, i + CONTACTS_PER_BATCH));
  }
  try {
    const reads: BatchReading[] = Array.from({ length: batches.length }, () => ({ ok: false }));
    const failures: unknown[] = [];
    let next = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const index = next++;
        if (index >= batches.length) return;
        try {
          reads[index] = { ok: true, compromissos: await batchAppointments(db, org, batches[index]!) };
        } catch (error) {
          failures.push(error);
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(PARALLEL_BATCHES, batches.length) }, () => worker()),
    );

    const organization = await db.from("organizations").select("settings").eq("id", org).single();
    if (organization.error) throw organization.error;

    const byContact = new Map<string, ProtectedAppointment[]>();
    const withoutReading = new Set<string>();
    for (let i = 0; i < batches.length; i += 1) {
      const reading = reads[i]!;
      if (!reading.ok) {
        for (const id of batches[i]!) withoutReading.add(id);
        continue;
      }
      for (const appointment of reading.compromissos) {
        if (!appointment.contact_id) continue;
        const current = byContact.get(appointment.contact_id);
        if (current) current.push(appointment);
        else byContact.set(appointment.contact_id, [appointment]);
      }
    }
    if (withoutReading.size > 0) {
      unavailableNotice({
        contatos: unique.length,
        contatos_adiados: withoutReading.size,
        lotes: batches.length,
        lotes_com_falha: batches.length - reads.filter((l) => l.ok).length,
        error: errorMessage(failures[0]),
      });
    }
    return new Map(
      contacts.map((id) => [
        id,
        withoutReading.has(id)
          ? unavailable(now)
          : calendarProtection(
              byContact.get(id) ?? [],
              organization.data.settings?.agenda,
              now,
            ),
      ]),
    );
  } catch (error) {
    unavailableNotice({
      contatos: unique.length,
      contatos_adiados: unique.length,
      error: errorMessage(error),
    });
    return new Map(contacts.map((id) => [id, unavailable(now)]));
  }
}
export async function calendarProtectionPg(
  db: Queryable,
  org: string,
  contact: string,
  now = new Date(),
): Promise<CalendarProtection> {
  try {
    const [appointments, organization] = await Promise.all([
      db.query<ProtectedAppointment>(
        "select id,contact_id,revision::float8,starts_at::text,ends_at::text,status from calendar_appointments where organization_id=$1 and contact_id=$2 and status in ('pending','confirmed')",
        [org, contact],
      ),
      db.query<{ settings: { agenda?: unknown } }>(
        "select settings from organizations where id=$1",
        [org],
      ),
    ]);
    if (!organization.rows[0]) throw new Error("agenda_org_missing");
    return calendarProtection(appointments.rows, organization.rows[0].settings?.agenda, now);
  } catch {
    unavailableNotice();
    return unavailable(now);
  }
}
export class CalendarDeferredError extends Error {
  constructor(public readonly protection: CalendarProtection) {
    super(`agenda:${protection.motivo}`);
    this.name = "AgendaDeferredError";
  }
}
