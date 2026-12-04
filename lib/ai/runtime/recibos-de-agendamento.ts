import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { APPOINTMENT_LOCATIONS } from "@/lib/agenda/tipos";
import { locationLabel } from "@/lib/agenda/locais";
import type { Queryable } from "@/lib/agent-engine/queue/queue";
import { instanteDoBanco } from "@/lib/tempo/agora";


export const ESCRITAS_DE_AGENDAMENTO: ReadonlySet<string> = new Set([
  "crm_book_appointment",
  "crm_find_and_book_appointment",
  "crm_reschedule_appointment",
  "crm_cancel_appointment",
  "crm_confirm_appointment",
  "crm_set_appointment_outcome",
]);


function sameInstant(a: unknown, b: unknown): boolean {
  const instant = instanteDoBanco(a);
  return instant !== null && instant === instanteDoBanco(b);
}

function endsAfter(start: unknown, end: unknown): boolean {
  const fromValue = instanteDoBanco(start);
  const until = instanteDoBanco(end);
  return fromValue !== null && until !== null && until > fromValue; // ISO em UTC ordena como texto
}

const receiptSchema = z
  .object({
    id: z.uuid(),
    status: z.literal("confirmed"),
    starts_at: z.iso.datetime({ offset: true }),
    ends_at: z.iso.datetime({ offset: true }),
    revision: z.number().int().positive(),
  })
  .refine((r) => endsAfter(r.starts_at, r.ends_at));

export type ReciboDeAgendamento = z.infer<typeof receiptSchema>;

/** Só o RESULTADO estruturado de uma mutação bem-sucedida; nunca argumentos ou prosa. */
export function extrairRecibosDeAgendamento(result: unknown): ReciboDeAgendamento[] {
  const r = z
    .object({
      marcado: z.boolean().optional(),
      remarcado: z.boolean().optional(),
      confirmado: z.boolean().optional(),
      aguarda_confirmacao: z.boolean().optional(),
      agenda_externa_nunca_lida: z.boolean().optional(),
      resultado_incerto: z.boolean().optional(),
      error: z.unknown().optional(),
      compromisso: z.unknown(),
    })
    .safeParse(result);
  if (
    !r.success ||
    r.data.error !== undefined ||
    r.data.resultado_incerto ||
    r.data.aguarda_confirmacao ||
    r.data.agenda_externa_nunca_lida ||
    !(r.data.marcado === true || r.data.remarcado === true || r.data.confirmado === true)
  )
    return [];
  const appointment = r.data.compromisso as Record<string, unknown> | null;
  if (
    !appointment ||
    (appointment.human_confirmation !== undefined &&
      !["not_required", "confirmed"].includes(String(appointment.human_confirmation)))
  )
    return [];

  const raw = Array.isArray(appointment.appointments) ? appointment.appointments : [appointment];
  const receipts = z.array(receiptSchema).min(1).max(20).safeParse(raw);
  return receipts.success ? receipts.data : [];
}

const rowSchema = receiptSchema.and(
  z.object({
    organization_id: z.uuid(),
    contact_id: z.uuid(),
    event_type_id: z.uuid(),
    time_zone: z.string().min(1),
    location_kind: z.enum(APPOINTMENT_LOCATIONS),
    location_details: z.string().nullable(),
    participant_name: z.string().trim().min(1).max(120).nullable(),
    service_requires_confirmation: z.boolean().nullable(),
    service_confirmed_by_user_id: z.uuid().nullable(),
    service_confirmed_at: z.string().nullable(),
    calendar_event_types: z.object({
      id: z.uuid(),
      organization_id: z.uuid(),
      name: z.string().min(1).max(200),
    }),
  }),
);

type BookingRow = z.infer<typeof rowSchema>;

export interface EvidenciaDeAgendamento extends ReciboDeAgendamento {
  organization_id: string;
  contact_id: string;
  event_type_id: string;
  tipo: string;
  local: string;
  time_zone: string;
  beneficiario: string | null;
}

interface ContactScope {
  organizationId: string;
  contactId: string | null;
}


function provesBooking(row: BookingRow, scope: ContactScope): boolean {
  return (
    row.organization_id === scope.organizationId &&
    row.contact_id === scope.contactId &&
    row.calendar_event_types.organization_id === scope.organizationId &&
    row.calendar_event_types.id === row.event_type_id &&
    !(
      row.service_requires_confirmation === true &&
      (!row.service_confirmed_by_user_id || !row.service_confirmed_at)
    )
  );
}


function projectEvidence(row: BookingRow): EvidenciaDeAgendamento {
  return {
    id: row.id,
    status: row.status,
    starts_at: row.starts_at,
    ends_at: row.ends_at,
    revision: row.revision,
    organization_id: row.organization_id,
    contact_id: row.contact_id,
    event_type_id: row.event_type_id,
    tipo: row.calendar_event_types.name,
    local: locationLabel(row.location_kind, row.location_details)!,
    time_zone: row.time_zone,
    beneficiario: row.participant_name,
  };
}

/**
 * Confere o recibo atual antes da revisão (inclusive replay de idempotência).
 * A leitura usa service role:
 */
export async function conferirRecibosDeAgendamento(
  db: SupabaseClient,
  scope: ContactScope,
  receipts: readonly ReciboDeAgendamento[],
): Promise<EvidenciaDeAgendamento[]> {
  if (!scope.contactId || receipts.length === 0) return [];
  const { data, error } = await db
    .from("calendar_appointments")
    .select(
      "id, organization_id, contact_id, event_type_id, status, starts_at, ends_at, revision, time_zone, location_kind, location_details, participant_name, service_requires_confirmation, service_confirmed_by_user_id, service_confirmed_at, calendar_event_types!calendar_appointments_event_type_id_fkey!inner(id, organization_id, name)",
    )
    .eq("organization_id", scope.organizationId)
    .eq("contact_id", scope.contactId)
    .eq("calendar_event_types.organization_id", scope.organizationId)
    .eq("service_block", false)
    .in(
      "id",
      receipts.map((r) => r.id),
    );
  if (error) throw new Error("booking_evidence_lookup_failed");
  if (!data || data.length !== receipts.length) return [];
  const evidenceItems: EvidenciaDeAgendamento[] = [];
  for (const receipt of receipts) {
    const parsed = rowSchema.safeParse(data.find((r) => r.id === receipt.id));
    if (!parsed.success) return [];
    const row = parsed.data;
    if (
      !provesBooking(row, scope) ||
      row.revision !== receipt.revision ||
      !sameInstant(row.starts_at, receipt.starts_at) ||
      !sameInstant(row.ends_at, receipt.ends_at)
    )
      return [];
    evidenceItems.push(projectEvidence(row));
  }
  return evidenceItems;
}


export const MAXIMO_DE_RESERVAS_NA_REVISAO = 20;

export interface AgendaDaRevisao {
  evidencias: EvidenciaDeAgendamento[];

  parcial: boolean;
}


export async function lerReservasConfirmadasDoContato(
  db: Queryable,
  scope: ContactScope,
  now: Date,
): Promise<AgendaDaRevisao> {
  if (!scope.contactId) return { evidencias: [], parcial: false };
  const { rows } = await db.query(
    `select a.id, a.organization_id, a.contact_id, a.event_type_id, a.status,
            a.time_zone, a.location_kind, a.location_details, a.participant_name,
            a.service_requires_confirmation, a.service_confirmed_by_user_id,
            to_json(a.revision) as revision,
            to_json(a.service_confirmed_at) as service_confirmed_at,
            to_json(a.starts_at) as starts_at,
            to_json(a.ends_at) as ends_at,
            json_build_object('id', t.id, 'organization_id', t.organization_id, 'name', t.name)
              as calendar_event_types
       from calendar_appointments a
       join calendar_event_types t
         on t.id = a.event_type_id and t.organization_id = a.organization_id
      where a.organization_id = $1
        and a.contact_id = $2
        and a.service_block = false
        and a.status = 'confirmed'
        and a.ends_at >= $3
      order by a.starts_at
      limit $4`,
    [scope.organizationId, scope.contactId, now.toISOString(), MAXIMO_DE_RESERVAS_NA_REVISAO + 1],
  );
  const evidenceItems = rows.slice(0, MAXIMO_DE_RESERVAS_NA_REVISAO).flatMap((rawValue) => {
    const row = rowSchema.safeParse(rawValue);
    return row.success && provesBooking(row.data, scope) ? [projectEvidence(row.data)] : [];
  });
  return { evidencias: evidenceItems, parcial: rows.length > MAXIMO_DE_RESERVAS_NA_REVISAO };
}


export async function lerAgendaDaRevisao(
  admin: SupabaseClient,
  db: Queryable,
  scope: ContactScope,
  turn: {
    recibos: readonly ReciboDeAgendamento[];
    geracaoDaAgenda: number;
    temEvidenciaComercial: boolean;
    agora: Date;
  },
): Promise<AgendaDaRevisao> {
  if (turn.geracaoDaAgenda === 0 && turn.temEvidenciaComercial) {
    return lerReservasConfirmadasDoContato(db, scope, turn.agora);
  }
  return {
    evidencias: await conferirRecibosDeAgendamento(admin, scope, turn.recibos),
    parcial: false,
  };
}
