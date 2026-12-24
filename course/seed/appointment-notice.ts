import { type Context, assertNoError } from "../seed-demo";

const deliveryId = (n: number) => `be7a0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const eventId = (n: number) => `be7b0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const MOBILE_OF_HELENA = "+5531998764521";

function daysAgo(n: number, h: number, m: number) {
  const sp = new Date(Date.now() - 3 * 3_600_000);
  return new Date(Date.UTC(sp.getUTCFullYear(), sp.getUTCMonth(), sp.getUTCDate() - n, h + 3, m));
}
const day = (n: number) => daysAgo(n, 12, 0).toISOString().slice(0, 10);

export async function seed(c: Context) {
  const { db, org, sessao: session, pessoa: person } = c;

  assertNoError(await db.from("case_notice_settings").delete().eq("organization_id", org), "aviso de caso de fábrica");

  assertNoError(await db.from("appointment_notice_settings").upsert({
    organization_id: org, uses_case_notice_number: false, channel_session_id: session,
    destination_phone: MOBILE_OF_HELENA, enabled: true, created_by: person.helena, updated_by: person.helena,
    updated_at: daysAgo(3, 18, 20).toISOString(),
  }, { onConflict: "organization_id" }), "config do aviso de agendamento");

  const ids = Array.from({ length: 7 }, (_, i) => deliveryId(i + 1));
  assertNoError(await db.from("appointment_notice_deliveries").delete().eq("organization_id", org).in("id", ids), "limpar entregas");

  type Row = { n: number; quando: Date; evento?: string; status: string; erro?: string; enviado?: boolean; resumoDoDia?: number };
  const ROWS: Row[] = [
    { n: 1, quando: daysAgo(1, 16, 40), evento: "appointment.cancelled", status: "sent", enviado: true },
    { n: 2, quando: daysAgo(1, 11, 15), evento: "appointment.rescheduled", status: "sent", enviado: true },
    { n: 3, quando: daysAgo(1, 9, 2), evento: "appointment.created", status: "failed", erro: "channel_disconnected" },
    { n: 4, quando: daysAgo(1, 7, 0), status: "sent", enviado: true, resumoDoDia: 1 },
    { n: 5, quando: daysAgo(2, 23, 10), evento: "appointment.created", status: "in_summary" },
    { n: 6, quando: daysAgo(2, 14, 30), evento: "appointment.created", status: "sent", enviado: true },
    { n: 7, quando: daysAgo(2, 7, 0), status: "sent", enviado: true, resumoDoDia: 2 },
  ];
  assertNoError(await db.from("appointment_notice_deliveries").insert(ROWS.map((l) => ({
    id: deliveryId(l.n), organization_id: org,
    kind: l.resumoDoDia ? "summary" : "notice",
    event_id: l.resumoDoDia ? null : eventId(l.n),
    event_type: l.evento ?? null,
    day: l.resumoDoDia ? day(l.resumoDoDia) : null,
    destination: MOBILE_OF_HELENA, channel_session_id: session,
    status: l.status, attempts: l.status === "failed" ? 3 : 1, error_code: l.erro ?? null,
    sent_at: l.enviado ? l.quando.toISOString() : null,
    created_at: l.quando.toISOString(),
  }))), "entregas do aviso de agendamento");
}
