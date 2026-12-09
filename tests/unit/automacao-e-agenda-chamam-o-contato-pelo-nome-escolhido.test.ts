import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: async () => ({ data: null, error: null }) }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { listAppointments } from "@/lib/calendar/consulta";
import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/create-or-move-lead";
import type { ActionCtx } from "@/lib/automation/types";
import { ORG_ID, PIPE, stage, pipelineRow, makeDb } from "@/tests/helpers/stages-db-double";

const STAGE = stage({ id: "novo", name: "New", position: 1000 });

async function tituloCreatedTo(contact: {
  name: string | null;
  display_name: string | null;
  phone_number: string | null;
}): Promise<unknown> {
  const db = makeDb({ contacts: [{ id: "contato-1", organization_id: ORG_ID }], pipelines: [pipelineRow({ id: PIPE, name: "Pipeline" })], stages: [STAGE], leads: [] });
  const ctx: ActionCtx = {
    admin: db.client as unknown as ActionCtx["admin"],
    organizationId: ORG_ID,
    ruleId: "rule-1",
    ruleName: "First contact",
    event: {} as ActionCtx["event"],
    requestId: "req-1",
    context: { contact: { id: "contato-1", ...contact } },
  };
  const result = await getAction("create_or_move_lead")!.execute(ctx, { pipeline_id: PIPE, stage_id: "novo" });
  expect(result.status).toBe("success");
  expect(db.tabelas.crm_leads).toHaveLength(1);
  return db.tabelas.crm_leads[0]?.title;
}

describe("automation titles the business by the chosen name", () => {
  it("the name on the record beats the name on the WhatsApp profile", async () => {
    expect(await tituloCreatedTo({ name: "Kaio Gomes", display_name: "🌸 Kaio", phone_number: "+5531988887777" })).toBe(
      "Kaio Gomes",
    );
  });

  it("technical identifier does not become a title: it ends up on the phone", async () => {


    expect(
      await tituloCreatedTo({ name: null, display_name: "Contato 543134@lid", phone_number: "+5531988887777" }),
    ).toBe("+5531988887777");
  });
});


function calendarWith(contacts: unknown): SupabaseClient {
  const row = {
    id: "ag-1",
    title: "Consultation",
    starts_at: "2026-09-20T13:00:00.000Z",
    ends_at: "2026-09-20T13:30:00.000Z",
    time_zone: "America/Sao_Paulo",
    status: "confirmed",
    revision: 1,
    meeting_state: "none",
    meeting_url: null,
    owner_user_id: null,
    contact_id: "contato-1",
    contacts,
  };
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    limit: () => chain,
    in: () => chain,
    gte: () => chain,
    lt: () => chain,
    then: (res: (v: unknown) => unknown) => Promise.resolve({ data: [row], error: null }).then(res),
  };
  return { from: () => chain } as unknown as SupabaseClient;
}

async function nameInCalendar(contacts: unknown): Promise<string | null> {
  const r = await listAppointments(calendarWith(contacts), ORG_ID, { contactId: "contato-1", limite: 20 });
  if (!r.ok) throw new Error(`a listagem recusou: ${r.codigo}`);
  expect(r.agendamentos).toHaveLength(1);
  return r.agendamentos[0]!.contatoNome;
}

describe("the calendar calls the contact by the chosen name", () => {
  it("embed as OBJECT: the name of the record beats that of the WhatsApp profile", async () => {
    expect(await nameInCalendar({ name: "Kaio Gomes", display_name: "🌸 Kaio" })).toBe("Kaio Gomes");
  });

  it("embed as ARRAY: technical identifier does not become a person's name", async () => {
    expect(await nameInCalendar([{ name: null, display_name: "Contato 543134@lid" }])).toBeNull();
  });

  it("without a name on the file, the name on the WhatsApp profile appears — it doesn’t disappear", async () => {
    expect(await nameInCalendar([{ name: null, display_name: "Kaio" }])).toBe("Kaio");
  });
});
