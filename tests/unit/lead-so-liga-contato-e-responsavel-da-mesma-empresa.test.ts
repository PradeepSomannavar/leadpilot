// @vitest-environment node














import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PIPELINE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const STAGE = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const LEAD = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const CONTACT = "10000000-0000-4000-8000-00000000000a";
const CONTACT_B = "10000000-0000-4000-8000-00000000000b";
const CONTACT_NONEXISTENT = "10000000-0000-4000-8000-000000000000";

const ATTENDANT = "20000000-0000-4000-8000-00000000000a";
const MEMBER_B = "20000000-0000-4000-8000-00000000000b";
const DISABLED = "20000000-0000-4000-8000-0000000000de";
const VIEWER = "20000000-0000-4000-8000-0000000000ee";

const tables: Record<string, Row[]> = {};
const writes: { tabela: string; tipo: "insert" | "update"; valores: Row }[] = [];

let refusalDoTrigger: { code: string; message: string } | null = null;

function restartDatabase() {
  tables.crm_stages = [{ id: STAGE, pipeline_id: PIPELINE, organization_id: ORG }];
  tables.organizations = [{ id: ORG, currency: "BRL" }];
  tables.contacts = [
    { id: CONTACT, organization_id: ORG },
    { id: CONTACT_B, organization_id: ORG_B },
  ];
  tables.user_organizations = [
    { user_id: ATTENDANT, organization_id: ORG, role: "agent", revoked_at: null },
    { user_id: MEMBER_B, organization_id: ORG_B, role: "admin", revoked_at: null },
    { user_id: DISABLED, organization_id: ORG, role: "agent", revoked_at: "2026-09-01T00:00:00Z" },
    { user_id: VIEWER, organization_id: ORG, role: "viewer", revoked_at: null },
  ];
  tables.crm_leads = [
    {
      id: LEAD,
      organization_id: ORG,
      contact_id: null,
      owner_user_id: DISABLED,
      owner_agent_id: null,
      owner_kind: "user",
      title: "Deal",
      tags: [],
      custom_fields: {},
    },
  ];
  writes.length = 0;
  refusalDoTrigger = null;
}


function query(table: string) {
  const filters: [string, unknown][] = [];
  let write: { tipo: "insert" | "update"; valores: Row } | null = null;
  const rows = () =>
    (tables[table] ?? []).filter((l) => filters.every(([c, v]) => (l[c] ?? null) === v));
  const resolve = async () => {
    if (write && refusalDoTrigger) return { data: null, error: refusalDoTrigger };
    if (write?.tipo === "insert") {
      writes.push({ tabela: table, ...write });
      return { data: { id: "lead-novo", ...write.valores }, error: null };
    }
    if (write?.tipo === "update") {
      const target = rows()[0];
      if (!target) return { data: null, error: null };
      writes.push({ tabela: table, ...write });
      return { data: { ...target, ...write.valores }, error: null };
    }
    return { data: rows()[0] ?? null, error: null };
  };
  const q: Record<string, unknown> = {
    select: () => q,
    eq: (c: string, v: unknown) => (filters.push([c, v]), q),
    is: (c: string, v: unknown) => (filters.push([c, v]), q),
    order: () => q,
    limit: () => q,
    insert: (values: Row) => ((write = { tipo: "insert", valores: values }), q),
    update: (values: Row) => ((write = { tipo: "update", valores: values }), q),
    maybeSingle: resolve,
    single: resolve,
  };
  return q;
}

const database = {
  from: (t: string) => query(t),
  rpc: () => Promise.resolve({ error: null }),
};

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => database }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/atendimento/origem", () => ({ observeServiceOrigin: async () => "humano" }));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
  stageChangeReason: () => "movido",
}));

import { createLeadHandler, updateLeadHandler } from "@/app/api/v1/leads/_handler";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { montaPayloadDoClone, type OrigemParaClonar } from "@/lib/leads/clonar-para-funil";
import { crmCreateLead, crmUpdateLead } from "@/lib/mcp/tools/leads";

const ctx = {
  organization_id: ORG,
  actor: { type: "user" as const, id: ATTENDANT },
  requestId: "req-1",
};
const ctxMcp = {
  supabase: database,
  organizationId: ORG,
  actor: { type: "user", id: ATTENDANT },
  requestId: "req-1",
} as never;

const newValue = (extra: Row = {}) =>
  ({ pipeline_id: PIPELINE, stage_id: STAGE, title: "Lead", tags: [], source: "manual", ...extra }) as never;

const leadsRecorded = () => writes.filter((e) => e.tabela === "crm_leads");
const firstLead = () => {
  const [lead] = leadsRecorded();
  if (!lead) throw new Error("nenhuma escrita em crm_leads");
  return lead;
};

beforeEach(() => {
  restartDatabase();
  vi.mocked(emitLeadActivity).mockClear();
});

describe("createLeadHandler — contact", () => {
  it("contact from ANOTHER company: 404, and nothing is recorded", async () => {
    await expect(
      createLeadHandler(database as never, ctx, newValue({ contact_id: CONTACT_B })),
    ).rejects.toMatchObject({ status: 404, code: "not_found" });
    expect(leadsRecorded()).toHaveLength(0);
  });

  it("uuid that does not exist: the SAME 404 (does not confirm the existence of others, and is not 500 from FK)", async () => {
    const refusalB = await createLeadHandler(database as never, ctx, newValue({ contact_id: CONTACT_B })).catch((e) => e);
    const refusalNonexistent = await createLeadHandler(
      database as never,
      ctx,
      newValue({ contact_id: CONTACT_NONEXISTENT }),
    ).catch((e) => e);
    expect([refusalNonexistent.status, refusalNonexistent.code, refusalNonexistent.message]).toEqual([
      refusalB.status,
      refusalB.code,
      refusalB.message,
    ]);
    expect(leadsRecorded()).toHaveLength(0);
  });

  it("company's own contact: records with the contact", async () => {
    await createLeadHandler(database as never, ctx, newValue({ contact_id: CONTACT }));
    expect(leadsRecorded()).toHaveLength(1);
    expect(firstLead().valores).toMatchObject({ contact_id: CONTACT, organization_id: ORG });
  });
});

describe("createLeadHandler — responsible", () => {
  it.each([
    ["membro de outra empresa", MEMBER_B],
    ["desligado da empresa", DISABLED],
    ["viewer (não atende)", VIEWER],
  ])("%s: 422, and nothing is recorded", async (name, owner) => {
    await expect(
      createLeadHandler(database as never, ctx, newValue({ owner_user_id: owner })),
    ).rejects.toMatchObject({ status: 422, code: "validation_failed" });
    expect(leadsRecorded()).toHaveLength(0);
  });

  it("active attendant from the company itself: records with the person responsible", async () => {
    await createLeadHandler(database as never, ctx, newValue({ owner_user_id: ATTENDANT }));
    expect(firstLead().valores).toMatchObject({ owner_user_id: ATTENDANT, owner_kind: "user" });
  });
});

describe("updateLeadHandler", () => {
  it("contact from another company: 404, and the lead is not touched", async () => {
    await expect(
      updateLeadHandler(database as never, ctx, LEAD, { contact_id: CONTACT_B } as never),
    ).rejects.toMatchObject({ status: 404, code: "not_found" });
    expect(leadsRecorded()).toHaveLength(0);
  });

  it("person responsible for another company: 422, and the lead is not touched", async () => {
    await expect(
      updateLeadHandler(database as never, ctx, LEAD, { owner_user_id: MEMBER_B } as never),
    ).rejects.toMatchObject({ status: 422, code: "validation_failed" });
    expect(leadsRecorded()).toHaveLength(0);
  });

  it("contact and person responsible for the company itself: record", async () => {
    await updateLeadHandler(database as never, ctx, LEAD, {
      contact_id: CONTACT,
      owner_user_id: ATTENDANT,
    } as never);
    expect(firstLead().valores).toMatchObject({ contact_id: CONTACT, owner_user_id: ATTENDANT });
  });

  it("resending the person responsible that the lead ALREADY has (even when disconnected) does not stop editing", async () => {
    await updateLeadHandler(database as never, ctx, LEAD, {
      title: "Negócio renomeado",
      owner_user_id: DISABLED,
    } as never);
    expect(firstLead().valores).toMatchObject({ title: "Negócio renomeado" });
  });
});

describe("through MCP (crm_create_lead / crm_update_lead go through the handler)", () => {
  it("crm_create_lead with contact from another company: 404, nothing recorded", async () => {
    await expect(
      crmCreateLead.handler(
        { pipeline_id: PIPELINE, stage_id: STAGE, title: "Pelo agente", contact_id: CONTACT_B } as never,
        ctxMcp,
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(leadsRecorded()).toHaveLength(0);
  });

  it("crm_update_lead with contact or person responsible for another company: declined, nothing recorded", async () => {
    await expect(
      crmUpdateLead.handler({ lead_id: LEAD, contact_id: CONTACT_B } as never, ctxMcp),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      crmUpdateLead.handler({ lead_id: LEAD, owner_user_id: MEMBER_B } as never, ctxMcp),
    ).rejects.toMatchObject({ status: 422 });
    expect(leadsRecorded()).toHaveLength(0);
  });
});

describe("the refusal of the bank trigger (migration 0403) becomes the same response, not 500", () => {
  it("PT404 in INSERT → 404 Contact not found", async () => {
    refusalDoTrigger = { code: "PT404", message: "Contact not found." };
    await expect(createLeadHandler(database as never, ctx, newValue())).rejects.toMatchObject({
      status: 404,
      code: "not_found",
    });
  });

  it("PT422 no UPDATE → 422 validation_failed", async () => {
    refusalDoTrigger = { code: "PT422", message: "The owner isn't an active agent in this organization." };
    await expect(
      updateLeadHandler(database as never, ctx, LEAD, { title: "Outro título" } as never),
    ).rejects.toMatchObject({ status: 422, code: "validation_failed" });
  });
});

describe("RLS refusal of crm_leads (42501) becomes 403, not 500", () => {
  const refusalOfRls = {
    code: "42501",
    message: 'new row violates row-level security policy for table "crm_leads"',
  };

  it("in INSERT (Attendant in 'own' mode, business without person in charge) → 403 forbidden", async () => {
    refusalDoTrigger = refusalOfRls;
    await expect(createLeadHandler(database as never, ctx, newValue())).rejects.toMatchObject({
      status: 403,
      code: "forbidden",
    });
    expect(leadsRecorded()).toHaveLength(0);
  });

  it("in UPDATE (same path as PATCH) → 403 forbidden", async () => {
    refusalDoTrigger = refusalOfRls;
    await expect(
      updateLeadHandler(database as never, ctx, LEAD, { title: "Outro título" } as never),
    ).rejects.toMatchObject({ status: 403, code: "forbidden" });
    expect(leadsRecorded()).toHaveLength(0);
  });

  it("42501 from another source (missing GRANT) continues 500 with the bank message", async () => {
    refusalDoTrigger = { code: "42501", message: "permission denied for function fn_x" };
    await expect(createLeadHandler(database as never, ctx, newValue())).rejects.toMatchObject({
      status: 500,
      code: "internal_error",
      message: "permission denied for function fn_x",
    });
    refusalDoTrigger = {
      code: "42501",
      message: 'new row violates row-level security policy for table "crm_lead_activities"',
    };
    await expect(
      updateLeadHandler(database as never, ctx, LEAD, { title: "Outro título" } as never),
    ).rejects.toMatchObject({ status: 500, code: "internal_error" });
  });

  it("the phrase explains why, rather than \"try again\"", async () => {
    refusalDoTrigger = refusalOfRls;
    const refusal = await createLeadHandler(database as never, ctx, newValue()).catch((e) => e);
    expect(refusal.message).toContain("based on the visibility set in the organization, it would fall outside what you can see.");
    expect(refusal.message).not.toMatch(/tente de novo|Erro interno/i);
  });
});

describe("clone to another funnel: the owner comes from the ORIGIN", () => {
  const origin = (owner: string): OrigemParaClonar =>
    ({
      id: LEAD,
      pipeline_id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      status: "open",
      title: "Deal",
      contact_id: CONTACT,
      owner_user_id: owner,
      owner_agent_id: null,
    }) as OrigemParaClonar;
  const stage = { id: STAGE, pipeline_id: PIPELINE } as never;

  it("owner disconnected: the clone is born WITHOUT an owner, and the timeline says why — never 422", async () => {
    await createLeadHandler(database as never, ctx, montaPayloadDoClone(origin(DISABLED), stage));
    expect(leadsRecorded()).toHaveLength(1);
    expect(firstLead().valores).toMatchObject({
      owner_user_id: null,
      owner_agent_id: null,
      owner_kind: null,
      contact_id: CONTACT,
    });
    expect(vi.mocked(emitLeadActivity)).toHaveBeenCalledWith(
      database,
      expect.objectContaining({ type: "lead_edited", reason: expect.stringContaining("no owner") }),
    );
  });

  it("owner still active: the clone maintains the owner, without extra activity", async () => {
    await createLeadHandler(database as never, ctx, montaPayloadDoClone(origin(ATTENDANT), stage));
    expect(firstLead().valores).toMatchObject({ owner_user_id: ATTENDANT, owner_kind: "user" });
    expect(vi.mocked(emitLeadActivity)).not.toHaveBeenCalled();
  });

  it("outside the clone, the same disconnected owner remains refused (422)", async () => {
    await expect(
      createLeadHandler(database as never, ctx, newValue({ owner_user_id: DISABLED })),
    ).rejects.toMatchObject({ status: 422 });
  });
});
