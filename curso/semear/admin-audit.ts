import { type Context, contactId, conversationId, requireValue, timeAgo, assertNoError } from "../semear-demonstracao";

export const EVENT = {
  transferencia: "ad100000-0000-4000-8000-000000000001",
  papel: "ad100000-0000-4000-8000-000000000002",
  convite: "ad100000-0000-4000-8000-000000000003",
  agente: "ad100000-0000-4000-8000-000000000004",
  bloqueio: "ad100000-0000-4000-8000-000000000005",
  fechada: "ad100000-0000-4000-8000-000000000006",
} as const;
const DAY = 60 * 24;

const OLD = Array.from({ length: 50 }, (_, i) => `ad100000-0000-4000-8000-0000000001${String(i).padStart(2, "0")}`);

async function seedOld(c: Context) {
  const existing = requireValue(await c.db.from("api_audit_log").select("id").in("id", OLD), "eventos antigos") as Array<{ id: string }>;
  const newValues = OLD.filter((id) => !existing.some((x) => x.id === id)).map((id) => {
    const i = OLD.indexOf(id);
    return {
      id, organization_id: c.org, action: "contact.updated", actor_user_id: c.pessoa.ana, created_at: timeAgo((10 + i) * DAY),
      resource_type: "contact", resource_id: contactId((i % 12) + 1), request_id: null,
      metadata: { fields: [i % 2 ? "tags" : "email"] },
    };
  });
  if (newValues.length) assertNoError(await c.db.from("api_audit_log").insert(newValues), "eventos antigos do registro");
}

export async function seed(c: Context) {
  const { db, org, pessoa: person, agenteId: agentId } = c;
  await seedOld(c);
  const ids = Object.values(EVENT);
  const existing = requireValue(await db.from("api_audit_log").select("id").in("id", ids), "eventos existentes") as Array<{ id: string }>;
  if (existing.length === ids.length) return;

  const carlos = requireValue(
    await db.from("user_organizations").select("id").eq("organization_id", org).eq("user_id", person.carlos).single(),
    "vínculo do Carlos",
  ) as { id: string };

  const events = [
    {
      id: EVENT.transferencia, action: "conversation.transferred", actor_user_id: person.ana, created_at: timeAgo(2 * 60 + 15),
      resource_type: "conversation", resource_id: conversationId(2), request_id: "b3f1c2a4-6d8e-4f10-9a2b-3c4d5e6f7a81",
      metadata: { to_user_id: person.carlos, note: "Paciente quer falar sobre o reembolso do convênio.", negocio_aberto: "sem_negocio_aberto" },
    },
    {
      id: EVENT.fechada, action: "conversation.closed", actor_user_id: person.carlos, created_at: timeAgo(2 * DAY),
      resource_type: "conversation", resource_id: conversationId(8), request_id: "c4a2d3b5-7e9f-4a21-8b3c-4d5e6f7a8b92",
      metadata: {},
    },
    {
      id: EVENT.bloqueio, action: "contact.blocked", actor_user_id: null, created_at: timeAgo(DAY),
      resource_type: "contact", resource_id: null, request_id: null,
      metadata: { reason: "stop_keyword", contact_id: contactId(11), origem: "whatsapp" },
    },
    {
      id: EVENT.papel, action: "team.role_changed", actor_user_id: person.helena, created_at: timeAgo(5 * DAY),
      resource_type: "membership", resource_id: carlos.id, request_id: "d5b3e4c6-8f0a-4b32-9c4d-5e6f7a8b9ca3",
      metadata: { target_user_id: person.carlos, old_role: "agent", new_role: "manager" },
    },
    {
      id: EVENT.convite, action: "member.invited", actor_user_id: person.helena, created_at: timeAgo(6 * DAY),
      resource_type: "membership", resource_id: "e6c4f5d7-9a1b-4c43-8d5e-6f7a8b9cadb4", request_id: "f7d5a6e8-0b2c-4d54-9e6f-7a8b9cadbec5",
      metadata: { email: "livia.nutri@clinicabemviver.com.br", role: "agent", email_dispatched: true, email_error: null, email_via: "resend" },
    },
    {
      id: EVENT.agente, action: "ai_agent.published", actor_user_id: person.helena, created_at: timeAgo(8 * DAY),
      resource_type: "ai_agent", resource_id: agentId, request_id: "a8e6b7f9-1c3d-4e65-8f7a-8b9cadbecfd6",
      metadata: { version_id: "9b7c8d0e-2f4a-4b76-9c8d-9cadbecfd0e7", previous_version_id: null },
    },
  ].filter((e) => !existing.some((x) => x.id === e.id));
  assertNoError(await db.from("api_audit_log").insert(events.map((e) => ({ ...e, organization_id: org }))), "eventos do registro");
}
