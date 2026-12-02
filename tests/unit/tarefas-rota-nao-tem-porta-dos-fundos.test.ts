import { NextRequest } from "next/server";
import { describe, expect, it, vi, beforeEach } from "vitest";

import { fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { portaDaAplicacao, type Db } from "@/lib/db";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db")>()),
  portaDaAplicacao: vi.fn(),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
const ANA = "11111111-1111-4111-8111-111111111111";
const LEAD = "44444444-4444-4444-8444-444444444444";
const TASK = "55555555-5555-4555-8555-555555555555";

function session(role: Role) {
  const user: AuthUser = {
    id: ANA,
    email: "ana@example.com",
    full_name: "Ana",
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role: role }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK[role] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG, name: "Org", role: role } }
      : { ok: false, response: fail("forbidden_role", `Requer role >= ${min}.`, 403, {}) },
  );
}

interface Answer {
  data?: unknown;
  error?: { code?: string; message: string } | null;
}


const COLUMN = { organization_id: 0, lead_id: 1, type: 3, reason: 9 } as const;

function doSupabase(responses: Answer[]) {
  const tables: string[] = [];
  const filters: Array<[string, unknown]> = [];
  const updates: unknown[] = [];
  let i = 0;
  const next = (): Answer => responses[Math.min(i++, responses.length - 1)] ?? { data: null };

  const from = (table: string) => {
    tables.push(table);
    const elo: Record<string, unknown> = {};
    const returns = () => {
      const r = next();
      return Promise.resolve({ data: r.data ?? null, error: r.error ?? null });
    };
    for (const metodo of ["select", "insert", "delete", "order", "limit", "in", "gte", "lte"]) {
      elo[metodo] = () => elo;
    }
    elo.update = (values: unknown) => (updates.push(values), elo);
    elo.eq = (column: string, value: unknown) => {
      filters.push([column, value]);
      return elo;
    };
    elo.single = returns;
    elo.maybeSingle = returns;
    elo.then = (response: (v: unknown) => unknown) => returns().then(response);
    return elo;
  };
  vi.mocked(createClient).mockResolvedValue({ from } as never);



  const queries: Array<{ sql: string; parametros: readonly unknown[] }> = [];
  const port: Db = {
    async query(sql, parameters = []) {
      queries.push({ sql, parametros: parameters });
      return [];
    },
    async queryOne(sql, parameters = []) {
      queries.push({ sql, parametros: parameters });
      return null;
    },
  };
  vi.mocked(portaDaAplicacao).mockReturnValue(port);

  const activities = () =>
    queries.filter((c) => c.sql.includes("insert into crm_lead_activities"));

  return { tabelas: tables, filtros: filters, consultas: queries, atividades: activities, atualizacoes: updates };
}

const ROW = {
  id: TASK,
  organization_id: ORG,
  title: "Call back",
  description: null,
  due_date: null,
  priority: "medium",
  status: "pending",
  lead_id: null,
  contact_id: null,
  assigned_to: null,
  created_by: ANA,
  created_at: "2026-09-02T10:00:00.000Z",
  updated_at: "2026-09-02T10:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  session("agent");
});

describe("GET /api/v1/tasks", () => {
  it("filters by the SESSION org, even with another org in the query", async () => {
    const spy = doSupabase([{ data: [ROW] }]);
    const { GET } = await import("@/app/api/v1/tasks/route");

    const response = await GET(
      new NextRequest(`http://x/api/v1/tasks?organization_id=${OTHER_ORG}`),
    );

    expect(response.status).toBe(200);
    expect(spy.filtros).toContainEqual(["organization_id", ORG]);
    expect(spy.filtros.flat()).not.toContain(OTHER_ORG);
  });

  it("only touches crm_tasks — no scheduling derived from custom_fields", async () => {
    const spy = doSupabase([{ data: [ROW] }]);
    const { GET } = await import("@/app/api/v1/tasks/route");

    await GET(new NextRequest("http://x/api/v1/tasks"));

    expect(spy.tabelas).toEqual(["crm_tasks"]);
  });

  it('"the table does not exist" becomes 500, never 200 with the data elsewhere', async () => {
    const spy = doSupabase([
      { error: { code: "42P01", message: 'relation "crm_tasks" does not exist' } },
    ]);
    const { GET } = await import("@/app/api/v1/tasks/route");

    const response = await GET(new NextRequest("http://x/api/v1/tasks"));

    expect(response.status).toBe(500);
    expect(spy.tabelas).toEqual(["crm_tasks"]);
  });

  it('"my" filters by SESSION ID', async () => {
    const spy = doSupabase([{ data: [ROW] }]);
    const { GET } = await import("@/app/api/v1/tasks/route");

    const response = await GET(new NextRequest("http://x/api/v1/tasks?assigned_to=me"));

    expect(response.status).toBe(200);
    expect(spy.filtros).toContainEqual(["assigned_to", ANA]);
  });

  it("a member's id only NARROWS the session org list — never opens another", async () => {
    const spy = doSupabase([{ data: [ROW] }]);
    const { GET } = await import("@/app/api/v1/tasks/route");

    const response = await GET(new NextRequest(`http://x/api/v1/tasks?assigned_to=${LEAD}`));

    expect(response.status).toBe(200);
    expect(spy.filtros).toContainEqual(["assigned_to", LEAD]);
    expect(spy.filtros).toContainEqual(["organization_id", ORG]);
  });

  it("assigned_to which is not `me`, `ninguem` nor an id is 422 — and does not touch the bank", async () => {
    const spy = doSupabase([{ data: [ROW] }]);
    const { GET } = await import("@/app/api/v1/tasks/route");

    const response = await GET(new NextRequest("http://x/api/v1/tasks?assigned_to=mariana"));

    expect(response.status).toBe(422);
    expect(spy.tabelas).toEqual([]);
  });

  it("without the parameter, it does not filter by person responsible", async () => {
    const spy = doSupabase([{ data: [ROW] }]);
    const { GET } = await import("@/app/api/v1/tasks/route");

    await GET(new NextRequest("http://x/api/v1/tasks"));

    expect(spy.filtros.map(([column]) => column)).not.toContain("assigned_to");
  });
});

describe("POST /api/v1/tasks", () => {
  function order(body: Record<string, unknown>) {
    return new NextRequest("http://x/api/v1/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("records with the org and session author, audits and returns 201", async () => {
    const spy = doSupabase([{ data: ROW }]);
    const { POST } = await import("@/app/api/v1/tasks/route");

    const response = await POST(order({ title: "Call back" }));

    expect(response.status).toBe(201);
    expect(spy.tabelas).toEqual(["crm_tasks"]);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "crm_task.created",
        organizationId: ORG,
        actorUserId: ANA,
      }),
    );
  });

  it("task tied to a business leaves a line on its timeline", async () => {
    const spy = doSupabase([{ data: { ...ROW, lead_id: LEAD } }]);
    const { POST } = await import("@/app/api/v1/tasks/route");

    await POST(order({ title: "Call back", lead_id: LEAD }));

    const activities = spy.atividades();
    expect(activities).toHaveLength(1);
    expect(activities[0]!.parametros[COLUMN.lead_id]).toBe(LEAD);
    expect(activities[0]!.parametros[COLUMN.type]).toBe("task_created");

    expect(activities[0]!.parametros[COLUMN.organization_id]).toBe(ORG);
    expect(activities[0]!.parametros[COLUMN.reason]).toBe("Call back");
  });

  it("SOLTA task does not invent timeline — lead_id is not null there", async () => {
    const spy = doSupabase([{ data: ROW }]);
    const { POST } = await import("@/app/api/v1/tasks/route");

    await POST(order({ title: "Revisar os textos do agente" }));

    expect(spy.atividades()).toEqual([]);
  });

  it("empty title is rejected with 422, not recorded as space", async () => {
    doSupabase([{ data: ROW }]);
    const { POST } = await import("@/app/api/v1/tasks/route");

    const response = await POST(order({ title: "   " }));

    expect(response.status).toBe(422);
  });

  it("viewer does not create task", async () => {
    session("viewer");
    doSupabase([{ data: ROW }]);
    const { POST } = await import("@/app/api/v1/tasks/route");

    const response = await POST(order({ title: "Call back" }));

    expect(response.status).toBe(403);
  });
});

describe("PATCH e DELETE /api/v1/tasks/[id]", () => {
  const ctx = { params: Promise.resolve({ id: TASK }) };

  function patch(body: Record<string, unknown>) {
    return new NextRequest(`http://x/api/v1/tasks/${TASK}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("Completing an open task leaves ONE completion line on the timeline", async () => {

    const spy = doSupabase([
      { data: { status: "pending" } },
      { data: { ...ROW, lead_id: LEAD, status: "done" } },
    ]);
    const { PATCH } = await import("@/app/api/v1/tasks/[id]/route");

    const response = await PATCH(patch({ status: "done" }), ctx);

    expect(response.status).toBe(200);
    expect(spy.atividades()).toHaveLength(1);
    expect(spy.atividades()[0]!.parametros[COLUMN.type]).toBe("task_completed");
  });

  it("saving an ALREADY completed task again does not repeat the line", async () => {
    const spy = doSupabase([
      { data: { status: "done" } },
      { data: { ...ROW, lead_id: LEAD, status: "done" } },
    ]);
    const { PATCH } = await import("@/app/api/v1/tasks/[id]/route");

    await PATCH(patch({ status: "done" }), ctx);

    expect(spy.atividades()).toEqual([]);
  });

  it.each([
    { caso: "editar o título de uma tarefa concluída", edicao: { title: "Título corrigido" } },
    { caso: "salvar de novo como concluída", edicao: { status: "done" } },
  ])("refuses $case when you haven't read the previous situation", async ({ edicao: edit }) => {
    const spy = doSupabase([
      { error: { code: "57014", message: "canceling statement due to statement timeout" } },
      { data: { ...ROW, lead_id: LEAD, status: "done" } },
    ]);
    const { PATCH } = await import("@/app/api/v1/tasks/[id]/route");

    const response = await PATCH(patch(edit), ctx);

    expect.soft(response.status).toBe(500);
    expect.soft(spy.atualizacoes).toEqual([]);
    expect.soft(spy.atividades()).toEqual([]);
    expect.soft(audit).not.toHaveBeenCalled();
  });

  it("Empty PATCH is 422 — screen can't say 'saved' about anything", async () => {
    doSupabase([{ data: ROW }]);
    const { PATCH } = await import("@/app/api/v1/tasks/[id]/route");

    const response = await PATCH(patch({}), ctx);

    expect(response.status).toBe(422);
  });

  it("delete task from another organization is 404, not 200", async () => {


    const spy = doSupabase([{ data: [] }]);
    const { DELETE } = await import("@/app/api/v1/tasks/[id]/route");

    const response = await DELETE(new NextRequest(`http://x/api/v1/tasks/${TASK}`), ctx);

    expect(response.status).toBe(404);
    expect(spy.filtros).toContainEqual(["organization_id", ORG]);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });
});


vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/impersonate/support")>()),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
