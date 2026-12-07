import { computeSlaBucket } from "../../lib/lgpd/balde-de-sla";
import { computeDueAt } from "../../lib/lgpd/sla";
import { type Context, contactId, requireValue, timeAgo, assertNoError } from "../semear-demonstracao";

export const REQUEST = {
  julianaExclusao: "7c41e9a2-5b10-4d3e-9f21-be7000000001",
  marianaExportacao: "2a8f03d6-91c4-4e7a-8b55-be7000000002",
  pedroExportacao: "d415b7e0-3a62-4f19-a8c3-be7000000003",
  antigoExclusao: "9e06c2f8-7d35-4b81-b6e4-be7000000004",
} as const;

const DAY = 24 * 60;
const STORE = "bemviver-suplementos";

function receivedInBucket(businessDays: number, bucket: string) {
  const now = new Date();
  for (let n = 0; n <= 40; n++) {
    const received = new Date(timeAgo(n * DAY + 95));
    const deadline = computeDueAt(received, businessDays).toISOString();
    if (computeSlaBucket(deadline, received.toISOString(), now) !== bucket) continue;
    return { received_at: received.toISOString(), due_at: deadline };
  }
  throw new Error(`nenhum dia de recebimento cai no balde ${bucket}`);
}

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;
  const ids = Object.values(REQUEST);
  assertNoError(await db.from("lgpd_requests").delete().eq("organization_id", org).in("id", ids), "limpar pedidos LGPD");

  const juliana = receivedInBucket(15, "overdue");
  const mariana = receivedInBucket(7, "warning");
  const pedro = receivedInBucket(7, "ok");
  const previouslyReceived = new Date(timeAgo(6 * DAY + 200));
  const old = { received_at: previouslyReceived.toISOString(), due_at: computeDueAt(previouslyReceived, 15).toISOString() };

  const customer = (id: string, name: string, email: string) => ({ id: Number(id), name: name, email });
  const rows = [
    {
      id: REQUEST.julianaExclusao, request_type: "redact", contact_id: contactId(3), external_customer_id: "48213907", ...juliana,
      request_payload: { customer: customer("48213907", "Juliana Castro", "juliana.castro@gmail.com"), store_id: STORE, orders_requested: [] },
    },
    {
      id: REQUEST.marianaExportacao, request_type: "data_request", contact_id: contactId(1), external_customer_id: "48190544", ...mariana,
      request_payload: {
        customer: customer("48190544", "Mariana Souza", "mariana.souza@outlook.com"), store_id: STORE, orders_requested: [],
        delivery: { method: "email", address: "mariana.souza@outlook.com" },
      },
    },
    {
      id: REQUEST.pedroExportacao, request_type: "data_request", contact_id: contactId(4), external_customer_id: "48227316", ...pedro,
      request_payload: {
        customer: customer("48227316", "Pedro Henrique Lima", "pedrohlima@gmail.com"), store_id: STORE, orders_requested: [],
        delivery: { method: "email", address: "pedrohlima@gmail.com" },
      },
    },
    {
      id: REQUEST.antigoExclusao, request_type: "redact", contact_id: null, external_customer_id: "47960281", ...old,
      status: "completed", completed_at: timeAgo(3 * DAY + 40), attempts: 1,
      request_payload: { customer: { id: 47960281 }, store_id: STORE, orders_requested: [] },
    },
  ].map((l) => ({ status: "received", attempts: 0, completed_at: null, source: "nuvemshop", scope: "contact", emergency: false, organization_id: org, ...l }));
  assertNoError(await db.from("lgpd_requests").insert(rows), "pedidos LGPD");

  const trail = [
    ...rows.map((l) => ({
      action: l.request_type === "redact" ? "lgpd.redact_received" : "lgpd.data_request_received",
      resource_id: l.id, actor_user_id: null as string | null, created_at: l.received_at,
      metadata: { source: "nuvemshop", store_id: STORE, external_customer_id: l.external_customer_id, contact_id: l.contact_id },
    })),
    {
      action: "lgpd.manually_approved", resource_id: REQUEST.antigoExclusao, actor_user_id: person.helena, created_at: timeAgo(5 * DAY + 30),
      metadata: { approved_reason: "Pedido de exclusão conferido com o cliente por telefone.", request_type: "redact" },
    },
    {
      action: "lgpd.redact_completed", resource_id: REQUEST.antigoExclusao, actor_user_id: null, created_at: timeAgo(3 * DAY + 40),
      metadata: { request_id: REQUEST.antigoExclusao },
    },
  ];
  const existing = requireValue(
    await db.from("api_audit_log").select("action, resource_id").eq("organization_id", org).in("resource_id", ids),
    "trilha existente",
  ) as Array<{ action: string; resource_id: string }>;
  const missing = trail.filter((t) => !existing.some((e) => e.action === t.action && e.resource_id === t.resource_id));
  if (missing.length) {
    assertNoError(await db.from("api_audit_log").insert(missing.map((t) => ({ ...t, organization_id: org, resource_type: "lgpd_request" }))), "trilha LGPD");
  }
}
