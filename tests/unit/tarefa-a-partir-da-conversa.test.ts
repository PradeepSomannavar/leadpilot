import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { portaDaAplicacao, type Db } from "@/lib/db";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db")>()),
  portaDaAplicacao: vi.fn(),
}));


vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/impersonate/support")>()),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const ANA = "11111111-1111-4111-8111-111111111111";
const REQUEST = "66666666-6666-4666-8666-666666666666";
const CONTACT = "77777777-7777-4777-8777-777777777777";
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

function doSupabase(responses: Answer[]) {
  const inseridas: Array<Record<string, unknown>> = [];
  const filters: Array<[string, unknown]> = [];
  let i = 0;
  const next = (): Answer => responses[Math.min(i++, responses.length - 1)] ?? { data: null };

  const from = () => {
    const elo: Record<string, unknown> = {};
    const returns = () => {
      const r = next();
      return Promise.resolve({ data: r.data ?? null, error: r.error ?? null });
    };
    for (const metodo of ["select", "update", "delete", "order", "limit", "in", "gte", "lte"]) {
      elo[metodo] = () => elo;
    }
    elo.insert = (row: Record<string, unknown>) => {
      inseridas.push(row);
      return elo;
    };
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
      const r = next();
      if (r.error) throw new Error(r.error.message);
      return [];
    },
    async queryOne(sql, parameters = []) {
      queries.push({ sql, parametros: parameters });
      const r = next();
      if (r.error) throw new Error(r.error.message);
      return (r.data ?? null) as never;
    },
  };
  vi.mocked(portaDaAplicacao).mockReturnValue(port);
  return { inseridas, filtros: filters, consultas: queries };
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
  contact_id: CONTACT,
  demanda_id: REQUEST,
  assigned_to: null,
  created_by: ANA,
  created_at: "2026-10-13T10:00:00.000Z",
  updated_at: "2026-10-13T10:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  session("agent");
});
describe("POST /api/v1/tasks — create from conversation (#2818)", () => {
  function order(body: Record<string, unknown>) {
    return new NextRequest("http://x/api/v1/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("⭐ records the link with the demand and the contact of the conversation", async () => {
    const spy = doSupabase([{ data: { id: REQUEST } }, { data: ROW }]);
    const { POST } = await import("@/app/api/v1/tasks/route");

    const response = await POST(
      order({
        title: "Confirmar o orçamento amanhã",
        demanda_id: REQUEST,
        contact_id: CONTACT,
      }),
    );

    expect(response.status).toBe(201);
    expect(spy.inseridas).toHaveLength(1);
    expect(spy.inseridas[0]).toMatchObject({
      title: "Confirmar o orçamento amanhã",
      demanda_id: REQUEST,
      contact_id: CONTACT,
      organization_id: ORG,
      created_by: ANA,
    });
  });

  it("accepts the creation with the demand (the column reached the insertion, it was not left out)", async () => {
    const spy = doSupabase([{ data: { id: REQUEST } }, { data: ROW }]);
    const { POST } = await import("@/app/api/v1/tasks/route");

    await POST(order({ title: "Verificar o orçamento", demanda_id: REQUEST }));

    expect(Object.keys(spy.inseridas[0] ?? {})).toContain("demanda_id");
  });

  it("(c) the old path continues: without demand_id the task is born separately", async () => {
    const spy = doSupabase([{ data: { ...ROW, demanda_id: null } }]);
    const { POST } = await import("@/app/api/v1/tasks/route");

    const response = await POST(order({ title: "Revisar os textos do agente" }));

    expect(response.status).toBe(201);
    expect(spy.inseridas[0]?.demanda_id).toBeUndefined();
  });

  it("⭐ demand from ANOTHER organization is refused with 422, and nothing is recorded", async () => {


    const spy = doSupabase([{ data: null }, { data: ROW }]);
    const { POST } = await import("@/app/api/v1/tasks/route");

    const response = await POST(order({ title: "Turn on", demanda_id: REQUEST }));

    expect(response.status).toBe(422);
    expect(spy.inseridas).toHaveLength(0);


    const rule = spy.consultas.find((c) => c.sql.includes("from demandas"));
    expect(rule?.sql).toContain("organization_id = $1");
    expect(rule?.parametros).toEqual([ORG, REQUEST]);
  });

  it("⭐ CLOSED demand is refused with 409, and nothing is recorded (#2842)", async () => {
    const spy = doSupabase([
      { data: { id: REQUEST, fechada_em: "2026-10-13T18:00:00.000Z" } },
      { data: ROW },
    ]);
    const { POST } = await import("@/app/api/v1/tasks/route");

    const response = await POST(order({ title: "Turn on", demanda_id: REQUEST }));

    expect(response.status).toBe(409);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe("state_conflict");
    expect(spy.inseridas).toHaveLength(0);
  });

  it("failure to check demand is 500, and nothing is recorded (closed failure)", async () => {
    const spy = doSupabase([{ error: { message: "boom" } }, { data: ROW }]);
    const { POST } = await import("@/app/api/v1/tasks/route");

    const response = await POST(order({ title: "Turn on", demanda_id: REQUEST }));

    expect(response.status).toBe(500);
    expect(spy.inseridas).toHaveLength(0);
  });

  it("demand_id that is not uuid is rejected with 422, not saved", async () => {
    const spy = doSupabase([{ data: ROW }]);
    const { POST } = await import("@/app/api/v1/tasks/route");

    const response = await POST(order({ title: "Turn on", demanda_id: "nao-e-uuid" }));

    expect(response.status).toBe(422);
    expect(spy.inseridas).toHaveLength(0);
  });
});

describe("GET /api/v1/tasks?demanda_id= — the inbox section (#2818)", () => {
  it("⭐ filters the tasks of ONE demand, and the filter reaches the bank", async () => {
    const spy = doSupabase([{ data: [ROW] }]);
    const { GET } = await import("@/app/api/v1/tasks/route");

    const response = await GET(new NextRequest(`http://x/api/v1/tasks?demanda_id=${REQUEST}`));

    expect(response.status).toBe(200);
    expect(spy.filtros).toContainEqual(["demanda_id", REQUEST]);


    expect(spy.filtros).toContainEqual(["organization_id", ORG]);
  });

  it("without demand_id does not filter by demand (the list on the screen remains entire)", async () => {
    const spy = doSupabase([{ data: [ROW] }]);
    const { GET } = await import("@/app/api/v1/tasks/route");

    await GET(new NextRequest("http://x/api/v1/tasks"));

    expect(spy.filtros.map(([column]) => column)).not.toContain("demanda_id");
  });

  it("unreadable demand_id is 422, never a list that appears empty", async () => {
    doSupabase([{ data: [] }]);
    const { GET } = await import("@/app/api/v1/tasks/route");

    const response = await GET(new NextRequest("http://x/api/v1/tasks?demanda_id=xxx"));

    expect(response.status).toBe(422);
  });
});

describe("PATCH /api/v1/tasks/[id] — link and unlink (#2818)", () => {
  const ctx = { params: Promise.resolve({ id: TASK }) };
  function patch(body: Record<string, unknown>) {
    return new NextRequest(`http://x/api/v1/tasks/${TASK}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("linking the demand for the edition records the id", async () => {
    doSupabase([{ data: { id: REQUEST } }, { data: { status: "pending" } }, { data: ROW }]);
    const { PATCH } = await import("@/app/api/v1/tasks/[id]/route");

    const response = await PATCH(patch({ demanda_id: REQUEST }), ctx);

    expect(response.status).toBe(200);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { campos: ["demanda_id"] } }),
    );
  });

  it("⭐ link by editing the demand of ANOTHER organization is 422, and the task does not change", async () => {
    const spy = doSupabase([{ data: null }, { data: { status: "pending" } }, { data: ROW }]);
    const { PATCH } = await import("@/app/api/v1/tasks/[id]/route");

    const response = await PATCH(patch({ demanda_id: REQUEST }), ctx);

    expect(response.status).toBe(422);
    const rule = spy.consultas.find((c) => c.sql.includes("from demandas"));
    expect(rule?.sql).toContain("organization_id = $1");
    expect(rule?.parametros).toEqual([ORG, REQUEST]);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("link by editing the CLOSED demand is 409, and the task does not change (#2842)", async () => {
    doSupabase([
      { data: { id: REQUEST, fechada_em: "2026-10-13T18:00:00.000Z" } },
      { data: { status: "pending" } },
      { data: ROW },
    ]);
    const { PATCH } = await import("@/app/api/v1/tasks/[id]/route");

    const response = await PATCH(patch({ demanda_id: REQUEST }), ctx);

    expect(response.status).toBe(409);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("unlink (null) does not query any demand", async () => {
    const spyNull = doSupabase([{ data: { status: "pending" } }, { data: { ...ROW, demanda_id: null } }]);
    const { PATCH } = await import("@/app/api/v1/tasks/[id]/route");

    const response = await PATCH(patch({ demanda_id: null }), ctx);

    expect(response.status).toBe(200);
    expect(spyNull.filtros).not.toContainEqual(["id", REQUEST]);
  });
});
