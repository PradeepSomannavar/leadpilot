import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";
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
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: () => true,
}));
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/impersonate/support")>()),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const ANA = "11111111-1111-4111-8111-111111111111";
const OF_OUT = "66666666-6666-4666-8666-666666666666";
const TASK = "55555555-5555-4555-8555-555555555555";

function session(role: Role = "agent") {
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
  assigned_to: ANA,
  created_by: ANA,
  created_at: "2026-10-11T10:00:00.000Z",
  updated_at: "2026-10-11T10:00:00.000Z",
};

interface Answer {
  data?: unknown;
  error?: { message: string } | null;
}


function double(responses: Answer[]) {
  const tables: string[] = [];
  const filters: Array<[string, unknown]> = [];
  let i = 0;
  const from = (table: string) => {
    tables.push(table);
    const r = responses[Math.min(i++, responses.length - 1)] ?? {};
    const returns = () => Promise.resolve({ data: r.data ?? null, error: r.error ?? null });
    const elo: Record<string, unknown> = {};
    for (const m of ["select", "insert", "update", "delete", "order", "limit", "in", "is", "neq"]) {
      elo[m] = () => elo;
    }
    elo.eq = (column: string, value: unknown) => (filters.push([column, value]), elo);
    elo.single = returns;
    elo.maybeSingle = returns;
    elo.then = (response: (v: unknown) => unknown) => returns().then(response);
    return elo;
  };
  return { client: { from }, tabelas: tables, filtros: filters };
}


function portFalse(answer: { linha?: unknown; erro?: Error } = {}) {
  const queries: Array<{ sql: string; parametros: readonly unknown[] }> = [];
  const port: Db = {
    async query(sql, parameters = []) {
      queries.push({ sql, parametros: parameters });
      return [];
    },
    async queryOne(sql, parameters = []) {
      queries.push({ sql, parametros: parameters });
      if (answer.erro) throw answer.erro;
      return (answer.linha ?? null) as never;
    },
  };
  return { porta: port, consultas: queries };
}


function build(team: { linha?: unknown; erro?: Error }, tasks: Answer[]) {
  const e = portFalse(team);
  const t = double(tasks);
  vi.mocked(portaDaAplicacao).mockReturnValue(e.porta);
  vi.mocked(createClient).mockResolvedValue(t.client as never);
  return { equipe: e, tarefas: t };
}

function post(body: Record<string, unknown>) {
  return new NextRequest("http://x/api/v1/tasks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function patch(body: Record<string, unknown>) {
  return new NextRequest(`http://x/api/v1/tasks/${TASK}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const ctx = { params: Promise.resolve({ id: TASK }) };

beforeEach(() => {
  vi.clearAllMocks();
  session();
});

describe("POST /api/v1/tasks — responsible", () => {
  it("⭐ person responsible outside the team is 422, and the task is NOT recorded", async () => {
    const m = build({ linha: null }, [{ data: ROW }]);
    const { POST } = await import("@/app/api/v1/tasks/route");

    const response = await POST(post({ title: "Call back", assigned_to: OF_OUT }));

    expect(response.status).toBe(422);
    expect(m.tarefas.tabelas).toEqual([]);
  });

  it("the team consulted is that of SESSION, and the member is accepted", async () => {
    const m = build({ linha: { user_id: ANA } }, [{ data: ROW }]);
    const { POST } = await import("@/app/api/v1/tasks/route");

    const response = await POST(post({ title: "Call back", assigned_to: ANA }));

    expect(response.status).toBe(201);
    expect(m.equipe.consultas).toHaveLength(1);
    const { sql, parametros: parameters } = m.equipe.consultas[0]!;
    expect(sql).toContain("from user_organizations");


    expect(parameters).toEqual([ORG, ANA]);
  });

  it("error when consulting the team is 500, never accept", async () => {
    const m = build({ erro: new Error("timeout") }, [{ data: ROW }]);
    const { POST } = await import("@/app/api/v1/tasks/route");

    const response = await POST(post({ title: "Call back", assigned_to: ANA }));

    expect(response.status).toBe(500);
    expect(m.tarefas.tabelas).toEqual([]);
  });

  it("Without a person in charge, the team is not even consulted", async () => {
    const m = build({ linha: null }, [{ data: { ...ROW, assigned_to: null } }]);
    const { POST } = await import("@/app/api/v1/tasks/route");

    const response = await POST(post({ title: "Call back" }));

    expect(response.status).toBe(201);
    expect(m.equipe.consultas).toEqual([]);
  });
});

describe("PATCH /api/v1/tasks/[id] — responsible", () => {
  it("⭐ switching to someone outside the team is 422, and the task is NOT touched", async () => {
    const m = build({ linha: null }, [{ data: { status: "pending" } }, { data: ROW }]);
    const { PATCH } = await import("@/app/api/v1/tasks/[id]/route");

    const response = await PATCH(patch({ assigned_to: OF_OUT }), ctx);

    expect(response.status).toBe(422);
    expect(m.tarefas.tabelas).toEqual([]);
  });

  it("editing just the title does not consult the team", async () => {
    const m = build({ linha: null }, [{ data: { status: "pending" } }, { data: ROW }]);
    const { PATCH } = await import("@/app/api/v1/tasks/[id]/route");

    const response = await PATCH(patch({ title: "Ligar na sexta" }), ctx);

    expect(response.status).toBe(200);
    expect(m.equipe.consultas).toEqual([]);
  });
});
