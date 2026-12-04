import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { portaDaAplicacao } from "@/lib/db";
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
const TASK = "55555555-5555-4555-8555-555555555555";

const ROW = {
  id: TASK,
  organization_id: ORG,
  title: "Call back",
  description: null,
  due_date: null,
  priority: "medium",
  status: "in_progress",
  lead_id: null,
  contact_id: null,
  demanda_id: null,
  assigned_to: null,
  created_by: ANA,
  created_at: "2026-11-01T10:00:00.000Z",
  updated_at: "2026-11-05T12:00:00.000Z",
};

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

interface Answer {
  data?: unknown;
  error?: { message: string; code?: string } | null;
}


function double(responses: Answer[]) {
  const tables: string[] = [];
  const filters: Array<[string, unknown]> = [];
  const limits: number[] = [];
  let i = 0;
  const from = (table: string) => {
    tables.push(table);
    const r = responses[Math.min(i++, responses.length - 1)] ?? {};
    const returns = () => Promise.resolve({ data: r.data ?? null, error: r.error ?? null });
    const elo: Record<string, unknown> = {};
    for (const m of ["select", "insert", "update", "delete", "order", "in", "is", "neq"]) {
      elo[m] = () => elo;
    }
    elo.limit = (n: number) => {
      limits.push(n);
      return elo;
    };
    elo.eq = (column: string, value: unknown) => (filters.push([column, value]), elo);
    elo.single = returns;
    elo.maybeSingle = returns;
    elo.then = (response: (v: unknown) => unknown) => returns().then(response);
    return elo;
  };
  return { client: { from }, tabelas: tables, filtros: filters, limites: limits };
}

const port: ReturnType<typeof double> = double([]);

beforeEach(() => {
  vi.clearAllMocks();
  session();
  vi.mocked(portaDaAplicacao).mockReturnValue({
    async query() {
      return [];
    },
    async queryOne() {
      return null as never;
    },
  });
});

function build(responses: Answer[]) {
  const d = double(responses);
  vi.mocked(createClient).mockResolvedValue(d.client as never);
  return d;
}

function get(query = "") {
  return new NextRequest(`http://x/api/v1/tasks${query}`, { method: "GET" });
}

function patch(body: Record<string, unknown>) {
  return new NextRequest(`http://x/api/v1/tasks/${TASK}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const ctx = { params: Promise.resolve({ id: TASK }) };

describe("GET /api/v1/tasks — the frame load", () => {
  it("⭐ the requested limit is what the query uses", async () => {
    const d = build([{ data: [ROW] }]);
    const { GET } = await import("@/app/api/v1/tasks/route");

    const response = await GET(get("?limite=200"));

    expect(response.status).toBe(200);
    expect(d.limites).toEqual([200]);
  });

  it("without `limite`, the list continues with the usual ceiling", async () => {
    const d = build([{ data: [ROW] }]);
    const { GET } = await import("@/app/api/v1/tasks/route");

    const response = await GET(get());

    expect(response.status).toBe(200);
    expect(d.limites).toEqual([500]);
  });

  it("⭐ limit above the ceiling is 422 named, and NOTHING is consulted", async () => {
    const d = build([{ data: [ROW] }]);
    const { GET } = await import("@/app/api/v1/tasks/route");

    const response = await GET(get("?limite=100000"));

    expect(response.status).toBe(422);
    expect(d.tabelas).toEqual([]);
    const body = (await response.json()) as { error?: { details?: Record<string, unknown> } };
    expect(body.error?.details).toHaveProperty("limite");
  });

  it("zero limit is also rejected — empty column is not a frame", async () => {
    const d = build([{ data: [ROW] }]);
    const { GET } = await import("@/app/api/v1/tasks/route");

    const response = await GET(get("?limite=0"));

    expect(response.status).toBe(422);
    expect(d.tabelas).toEqual([]);
  });
});

describe("PATCH /api/v1/tasks/[id] — move the card", () => {
  it("⭐ the change of situation is registered with WHO moved and FROM/TO where", async () => {
    build([{ data: { status: "pending" } }, { data: { ...ROW, status: "done" } }]);
    const { PATCH } = await import("@/app/api/v1/tasks/[id]/route");

    const response = await PATCH(patch({ status: "done" }), ctx);

    expect(response.status).toBe(200);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: ORG,
        actorUserId: ANA,
        action: "crm_task.updated",
        resourceId: TASK,
        metadata: expect.objectContaining({ de: "pending", para: "done" }),
      }),
    );
  });

  it("editing another field DOES NOT create a situation transition", async () => {
    build([{ data: { status: "pending" } }, { data: { ...ROW, status: "pending" } }]);
    const { PATCH } = await import("@/app/api/v1/tasks/[id]/route");

    const response = await PATCH(patch({ title: "Ligar na sexta" }), ctx);

    expect(response.status).toBe(200);
    const record = vi.mocked(audit).mock.calls.at(0)?.[0] as {
      metadata?: Record<string, unknown>;
    };
    expect(record.metadata).not.toHaveProperty("de");
    expect(record.metadata).not.toHaveProperty("para");
  });

  it("⭐ viewer receives NOMINATED refusal and task is not touched", async () => {
    session("viewer");
    const d = build([{ data: { status: "pending" } }, { data: ROW }]);
    const { PATCH } = await import("@/app/api/v1/tasks/[id]/route");

    const response = await PATCH(patch({ status: "done" }), ctx);

    expect(response.status).toBe(403);
    expect(((await response.json()) as { error?: { code?: string } }).error?.code).toBe(
      "forbidden_role",
    );
    expect(d.tabelas).toEqual([]);
  });

  it("writing remains tied to the organization of the session — other organization remains intact", async () => {
    const d = build([{ data: { status: "pending" } }, { data: { ...ROW, status: "done" } }]);
    const { PATCH } = await import("@/app/api/v1/tasks/[id]/route");

    await PATCH(patch({ status: "done" }), ctx);

    expect(d.filtros).toEqual(
      expect.arrayContaining([
        ["id", TASK],
        ["organization_id", ORG],
      ]),
    );
  });
});
