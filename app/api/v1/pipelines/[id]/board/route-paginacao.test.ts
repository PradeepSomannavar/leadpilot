import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({
    id: "11111111-1111-4111-8111-111111111111",
    idioma: "pt-BR",
  })),
}));

import { createClient } from "@/lib/supabase/server";
import {
  ORG_ID,
  OUTRA_ORG,
  PIPE,
  etapa,
  funilRow,
  makeDb,
  negocio,
  type DbOpts,
  type LeadRow,
} from "@/tests/helpers/stages-db-double";

function fullLine(id: string, posicao: number, over: Partial<LeadRow> = {}) {
  return {
    ...negocio(id, "e1"),
    title: `Negócio ${id}`,
    description: null,
    lost_reason: null,
    status: "open" as const,
    position_in_stage: posicao,
    value_cents: 1000,
    recurring_value_cents: null,
    recurring_period: null,
    recurring_months: null,
    currency: "BRL",
    owner_user_id: null,
    owner_kind: null,
    owner_agent_id: null,
    assigned_at: null,
    last_activity_at: "2026-01-01T00:00:00.000Z",
    stage_changed_at: "2026-01-01T00:00:00.000Z",
    expected_close_date: null,
    closed_at: null,
    source: "manual",
    source_metadata: {},
    external_id: null,
    custom_fields: {},
    tags: [],
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    created_by_user_id: null,
    ...over,
  };
}

/** Board database: one pipeline, the stages and the declared deals. */
function fakeDb(opts: DbOpts = {}) {
  return makeDb({
    pipelines: [funilRow({ id: PIPE, name: "Orders", settings: { fields: [], lost_reasons: [] } })],
    stages: [etapa({ id: "e1", name: "New", position: 1000 })],
    ...opts,
  });
}

async function readBoard(): Promise<{
  status: number;
  corpo: {
    data?: {
      pipeline?: { id: string };
      stages?: unknown[];
      leads?: Array<Record<string, unknown>>;
      truncado?: true;
    };
  };
  headers: Headers;
}> {
  const { GET } = await import("./route");
  const res = await GET(new NextRequest(`http://localhost/api/v1/pipelines/${PIPE}/board`), {
    params: Promise.resolve({ id: PIPE }),
  });
  return { status: res.status, corpo: (await res.json()) as never, headers: res.headers };
}

function recordingDb(opts: DbOpts = {}) {
  const db = fakeDb(opts);
  const real = db.client as unknown as {
    from: (t: string) => Record<string, unknown>;
    rpc: unknown;
    auth: unknown;
  };
  const queries: Array<{ tabela: string; chamadas: Array<{ metodo: string; args: unknown[] }> }> =
    [];

  const client = {
    rpc: real.rpc,
    auth: real.auth,
    from(table: string) {
      const target = real.from(table);
      const record = { tabela: table, chamadas: [] as Array<{ metodo: string; args: unknown[] }> };
      queries.push(record);
      const sum: unknown = new Proxy(target, {
        get(obj, prop) {
          const value = Reflect.get(obj, prop);
          if (typeof value !== "function") return value;
          return (...args: unknown[]) => {
            record.chamadas.push({ metodo: String(prop), args });
            const r = (value as (...a: unknown[]) => unknown).apply(obj, args);
            return r === obj ? sum : r;
          };
        },
      });
      return sum;
    },
  };
  vi.mocked(createClient).mockResolvedValue(client as never);
  return {
    db,
/** The paginated read of the deals: the only `crm_leads` one that uses `.range()`. */
    leituraDosNegocios() {
      const found = queries.find(
        (c) => c.tabela === "crm_leads" && c.chamadas.some((m) => m.metodo === "range"),
      );
      if (!found) throw new Error("a rota não emitiu leitura paginada de crm_leads");
      return found.chamadas;
    },
  };
}

const argDe = (calls: Array<{ metodo: string; args: unknown[] }>, metodo: string) =>
  calls.filter((c) => c.metodo === metodo).map((c) => c.args);

describe("GET /board — a leitura dos negócios não corta calado (#4321)", () => {
  it("⭐ (a) a consulta montada filtra pela organização e pede colunas EXPLÍCITAS", async () => {
    const record = recordingDb({ leads: [fullLine("n1", 10)] });

    const { status } = await readBoard();
    expect(status).toBe(200);

    const calls = record.leituraDosNegocios();
    const selection = String(argDe(calls, "select")[0]?.[0] ?? "");

    // Query shape: the session's organization (the one of the pipeline RLS released) and
    // the requested pipeline. Without the first, the index is useless.
    expect(argDe(calls, "eq")).toContainEqual(["organization_id", ORG_ID]);
    expect(argDe(calls, "eq")).toContainEqual(["pipeline_id", PIPE]);
    expect(argDe(calls, "neq")).toContainEqual(["status", "archived"]);

    // No `select("*")`: the list is the board contract's.
    expect(selection).not.toContain("*");
    for (const column of [
      "id",
      "organization_id",
      "pipeline_id",
      "stage_id",
      "position_in_stage",
      "status",
      "closed_at",
      "custom_fields",
      "tags",
    ]) {
      expect(selection).toContain(column);
    }

    // The board order and the proof of the end come from the same builder.
    const order = argDe(calls, "order").map((a) => a[0]);
    expect(order).toEqual(["position_in_stage", "id"]);
    expect(argDe(calls, "range")[0]).toEqual([0, 999]);
    // The first page asks for the exact `count`: it is what proves where the board ends.
    expect(argDe(calls, "select")[0]?.[1]).toEqual({ count: "exact" });
  });

  it("⭐ (b) 1.200 negócios voltam TODOS, na ordem position_in_stage, id", async () => {
    const rows = Array.from({ length: 1200 }, (_, i) =>
      fullLine(`n${String(i).padStart(4, "0")}`, (i % 37) * 10),
    );
    fakeDb({ leads: rows, maxRows: 1000 });

    const { status, corpo: body } = await readBoard();
    expect(status).toBe(200);

    const leads = body.data?.leads ?? [];
    const expected = [...rows]
      .sort(
        (a, b) =>
          a.position_in_stage - b.position_in_stage ||
          (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      )
      .map((l) => l.id);

    // The silent cut at 1,000 is exactly the defect: 200 deals vanished.
    expect(leads).toHaveLength(1200);
    expect(leads.map((l) => l.id)).toEqual(expected);
    expect(body.data?.truncado).toBeUndefined();
  });

  it("⭐ (c) o funil pequeno responde EXATAMENTE o que respondia antes", async () => {
    const rows = Array.from({ length: 10 }, (_, i) => fullLine(`n${i}`, (i + 1) * 10));
    fakeDb({ leads: rows });

    const { status, corpo: body, headers } = await readBoard();
    expect(status).toBe(200);

    // The contract above does not change: the same three keys, and nothing else.
    expect(Object.keys(body.data ?? {})).toEqual(["pipeline", "stages", "leads"]);
    expect(body.data?.pipeline?.id).toBe(PIPE);
    expect(body.data?.stages).toEqual([etapa({ id: "e1", name: "New", position: 1000 })]);
    expect(body.data?.leads).toEqual(rows);
    // No warning at all when the end was proven — the body is the usual one.
    expect(headers.get("X-Quadro-Truncado")).toBeNull();
  });

  it("⭐ (d) fim que não dá para provar AVISA em vez de silêncio", async () => {
    const rows = Array.from({ length: 5200 }, (_, i) =>
      fullLine(`n${String(i).padStart(4, "0")}`, i),
    );
    fakeDb({ leads: rows, maxRows: 1000 });

    const { status, corpo: body, headers } = await readBoard();
    expect(status).toBe(200);

    // What came is honest about itself: a slice, not the whole pipeline.
    expect(body.data?.truncado).toBe(true);
    expect(headers.get("X-Quadro-Truncado")).toBe("1");
    expect(body.data?.leads).toHaveLength(5000);
  });

  it("⭐ (e) negócio de OUTRA organização não aparece no quadro", async () => {
    fakeDb({
      leads: [
        fullLine("da-casa-1", 10),
        fullLine("da-casa-2", 20),
        fullLine("de-fora", 30, { organization_id: OUTRA_ORG }),
      ],
    });

    const { status, corpo: body } = await readBoard();
    expect(status).toBe(200);

    const ids = (body.data?.leads ?? []).map((l) => l.id);
    expect(ids).toEqual(["da-casa-1", "da-casa-2"]);
    expect(ids).not.toContain("de-fora");
  });
});
