import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

import { type RespostaDoRelatorioComercial } from "@/lib/relatorios/comercial";

const ORG = "11111111-1111-1111-1111-111111111111";

interface Query {
  tabela: string;
  ops: string[];
}

function makeDb(rows: Record<string, unknown>[], opts: { semData?: number } = {}) {
  const queries: Query[] = [];

  function builder(table: string) {
    const record: Query = { tabela: table, ops: [] };
    queries.push(record);
    let head = false;
    let range: [number, number] | null = null;

    const b: Record<string, unknown> = {
      select(_columns: string, cfg?: { count?: string; head?: boolean }) {
        if (cfg?.head) head = true;
        record.ops.push("select");
        return b;
      },
      eq(column: string, value: unknown) {
        record.ops.push(`eq:${column}=${String(value)}`);
        return b;
      },
      gte(column: string, value: unknown) {
        record.ops.push(`gte:${column}=${String(value)}`);
        return b;
      },
      lt(column: string, value: unknown) {
        record.ops.push(`lt:${column}=${String(value)}`);
        return b;
      },
      is(column: string, value: unknown) {
        record.ops.push(`is:${column}=${String(value)}`);
        return b;
      },
      order(column: string) {
        record.ops.push(`order:${column}`);
        return b;
      },
      range(start: number, end: number) {
        range = [start, end];
        record.ops.push(`range:${start}-${end}`);
        return b;
      },
      then(ok: (v: unknown) => unknown, failure?: (e: unknown) => unknown) {
        const response = head
          ? { data: null, error: null, count: opts.semData ?? 0 }
          : {
              data: range ? rows.slice(range[0], range[1] + 1) : rows,
              error: null,
              count: rows.length,
            };
        return Promise.resolve(response).then(ok, failure);
      },
    };
    return b;
  }

  const db = { from: vi.fn(builder) };
  vi.mocked(createClient).mockResolvedValue(db as never);
  return { db, consultas: queries };
}

function authOk() {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1", idioma: "pt-BR", is_platform_admin: false, support: false },
    org: {
      orgId: ORG,
      name: "Business",
      role: "viewer",
      timezone: "America/Sao_Paulo",
      currency: "BRL",
    },
  } as never);
}

function request(query = "?de=2026-09-01&ate=2026-09-30") {
  return new NextRequest(`http://localhost/api/v1/reports/comercial${query}`);
}

function win(patch: Record<string, unknown> = {}) {
  return {
    id: "lead-1",
    status: "won",
    value_cents: 50_000,
    currency: "BRL",
    contact_id: "c1",
    tags: ["plano"],
    closed_at: "2026-09-10T15:00:00.000Z",
    contacts: { id: "c1", display_name: "Ana", name: "Ana", phone_number: "+55 11 9" },
    ...patch,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/reports/comercial", () => {
  it("(e) returns 200 with X-Request-Id and the period in the ORGANIZATION time zone", async () => {
    authOk();
    makeDb([win()]);

    const { GET } = await import("./route");
    const res = await GET(request());

    expect(res.status).toBe(200);
    expect(res.headers.get("X-Request-Id")).toBeTruthy();

    const body = (await res.json()) as { data: RespostaDoRelatorioComercial };
    expect(body.data.clientes).toEqual([{ contact_id: "c1", centavos: 50_000, negocios: 1 }]);
    expect(body.data.tags).toEqual([{ tag: "plano", centavos: 50_000, negocios: 1 }]);
    // São Paulo: the day starts at 03:00Z.
    expect(body.data.janela.tz).toBe("America/Sao_Paulo");
    expect(body.data.janela.from).toBe("2026-09-01T03:00:00.000Z");
    expect(body.data.janela.to).toBe("2026-10-01T03:00:00.000Z");
    // The contact name is included in the embedded resource.
    expect(body.data.contatos.c1?.display_name).toBe("Ana");
  });

  it("the SQL receives organization, won status, and the half-open date range", async () => {
    authOk();
    const { consultas: queries } = makeDb([win()]);

    const { GET } = await import("./route");
    await GET(request());

    const leads = queries.filter((c) => c.tabela === "crm_leads" && c.ops.includes("select"));
    const first = leads[0]?.ops.join(" ") ?? "";
    expect(first).toContain(`eq:organization_id=${ORG}`);
    expect(first).toContain("eq:status=won");
    expect(first).toContain("gte:closed_at=2026-09-01T03:00:00.000Z");
    expect(first).toContain("lt:closed_at=2026-10-01T03:00:00.000Z");
  });

  it("(c) an empty period returns explicit ZEROS and 200 — not an error", async () => {
    authOk();
    makeDb([]);

    const { GET } = await import("./route");
    const res = await GET(request("?de=2026-09-01&ate=2026-09-02"));

    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: RespostaDoRelatorioComercial };
    // No separate sales total: the revenue figure matches the Revenue screen.
    expect(body.data).not.toHaveProperty("faturamento_centavos");
    expect(body.data.negocios_ganhos).toBe(0);
    expect(body.data.tags).toEqual([]);
    expect(body.data.clientes).toEqual([]);
    expect(body.data.sem_dados).toBe(true);
    expect(body.data.motivo).toBe("nenhum_negocio_ganho_no_periodo");
  });

  it("(f) the screen makes TWO queries, and the query count does not grow with tags or customers", async () => {
    authOk();
    const few = makeDb([win()]);
    const { GET } = await import("./route");
    await GET(request());
    const withFew = few.consultas.length;

    vi.clearAllMocks();
    authOk();
    const many = makeDb(
      Array.from({ length: 40 }, (_, i) =>
        win({
          id: `lead-${i}`,
          contact_id: `contato-${i}`,
          tags: [`tag-${i}`, "plano"],
          value_cents: 1_000 * (i + 1),
        }),
      ),
    );
    await GET(request());
    const withMany = many.consultas.length;

    expect(withFew).toBe(2);
    expect(withMany).toBe(2);
    // No per-tag or per-customer queries: contacts are embedded in the deals.
    expect(many.consultas.filter((c) => c.tabela === "contacts")).toHaveLength(0);
  });

  it("counts wins WITHOUT a closing date instead of hiding them", async () => {
    authOk();
    makeDb([win()], { semData: 3 });

    const { GET } = await import("./route");
    const res = await GET(request());

    const body = (await res.json()) as { data: RespostaDoRelatorioComercial };
    expect(body.data.excluidos.sem_data_de_ganho).toBe(3);
  });

  it("an inverted period returns 422 because zero would read as 'we sold nothing'", async () => {
    authOk();
    makeDb([]);

    const { GET } = await import("./route");
    const res = await GET(request("?de=2026-09-30&ate=2026-09-01"));

    expect(res.status).toBe(422);
  });

  it("a period above the limit returns 422", async () => {
    authOk();
    makeDb([]);

    const { GET } = await import("./route");
    const res = await GET(request("?de=2024-01-01&ate=2026-01-01"));

    expect(res.status).toBe(422);
  });

  it("400 days between dates is accepted — the same limit as the Revenue screen", async () => {
    authOk();
    makeDb([]);

    const { GET } = await import("./route");
    const res = await GET(request("?de=2025-01-01&ate=2026-02-05"));

    expect(res.status).toBe(200);
  });

  it("401 days between dates is rejected, and the limit is stated in details", async () => {
    authOk();
    makeDb([]);

    const { GET } = await import("./route");
    const res = await GET(request("?de=2025-01-01&ate=2026-02-06"));

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { details?: { maximo_dias?: number } } };
    expect(body.error.details?.maximo_dias).toBe(400);
  });

  it("without auth, passes through the requireRole response and does not read the database", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("unauthenticated", "Auth required.", 401, {}),
    } as never);
    const { db } = makeDb([win()]);

    const { GET } = await import("./route");
    const res = await GET(request());

    expect(res.status).toBe(401);
    expect(db.from).not.toHaveBeenCalled();
  });
});
