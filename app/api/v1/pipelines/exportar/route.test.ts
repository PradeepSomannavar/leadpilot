import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  guard: vi.fn(),
  audit: vi.fn(),
  from: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.guard }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: h.from }) }));

import { GET } from "@/app/api/v1/pipelines/exportar/route";
import { TETO_DE_ITENS_DO_BLUEPRINT } from "@/lib/templates/blueprint";
import { lerBlueprintDeFunis } from "@/lib/templates/blueprint-de-funis";

const ORG = "c7d40000-0000-4000-8000-000000000031";
const USER = "c7d40000-0000-4000-8000-000000000032";

type Row = Record<string, unknown>;

interface FakeQuery {
  q: unknown;
  filtros: Record<string, unknown>;
  ordens: Array<[string, unknown]>;
  limite: () => number | null;
  colunas: () => string;
  em: () => unknown[] | null;
}

/** Fake PostgREST query: records filters and ordering and resolves with the data. */
function query(result: { data?: unknown; error?: unknown }): FakeQuery {
  const filters: Record<string, unknown> = {};
  const orders: Array<[string, unknown]> = [];
  let limitValue: number | null = null;
  let columns = "";
  let em: unknown[] | null = null;

  const q = {
    select(cols: string) {
      columns = cols;
      return q;
    },
    eq(column: string, value: unknown) {
      filters[column] = value;
      return q;
    },
    in(column: string, values: unknown[]) {
      em = values;
      return q;
    },
    order(column: string, options?: unknown) {
      orders.push([column, options]);
      return q;
    },
    limit(value: number) {
      limitValue = value;
      return q;
    },
    then<T>(resolve: (value: unknown) => T) {
      return Promise.resolve(result).then(resolve);
    },
  };

  return {
    q,
    filtros: filters,
    ordens: orders,
    limite: () => limitValue,
    colunas: () => columns,
    em: () => em,
  };
}

function request(): NextRequest {
  return new NextRequest("http://localhost/api/v1/pipelines/exportar");
}

const PIPELINES = [
  { id: "p1", name: "Clínica", description: "Income", position: 1000 },
  { id: "p2", name: "Follow-up", description: null, position: 2000 },
];

const STAGES = [
  {
    pipeline_id: "p1",
    name: "New",
    color: "#22c55e",
    is_won: false,
    is_lost: false,
    position: 1000,
  },
  {
    pipeline_id: "p1",
    name: "Won",
    color: null,
    is_won: true,
    is_lost: false,
    position: 2000,
  },
  {
    pipeline_id: "p2",
    name: "Waiting",
    color: "#64748b",
    is_won: false,
    is_lost: false,
    position: 1000,
  },
];

/** Two tables, in the order the route queries them. */
function dbWithTwoReads(
  pipelines: Row[],
  stages: Row[],
): { funis: FakeQuery; etapas: FakeQuery } {
  const pipelineRead = query({ data: pipelines, error: null });
  const stageRead = query({ data: stages, error: null });
  h.from.mockImplementation((table: string) => {
    if (table === "crm_pipelines") return pipelineRead.q;
    if (table === "crm_stages") return stageRead.q;
    throw new Error(`tabela inesperada: ${table}`);
  });
  return { funis: pipelineRead, etapas: stageRead };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.guard.mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt-BR" },
    org: { orgId: ORG, role: "manager" },
  });
  h.audit.mockResolvedValue(undefined);
});

describe("GET /pipelines/exportar", () => {
  it("reads only active pipelines in the active organization, in board order", async () => {
    const db = dbWithTwoReads(PIPELINES, STAGES);

    await GET(request());

    expect(h.from).toHaveBeenCalledWith("crm_pipelines");
    expect(db.funis.filtros).toEqual({ organization_id: ORG, is_archived: false });
    expect(db.funis.ordens[0]).toEqual(["position", { ascending: true }]);
    // One over the limit is enough to detect overflow.
    expect(db.funis.limite()).toBe(TETO_DE_ITENS_DO_BLUEPRINT + 1);

    expect(h.from).toHaveBeenCalledWith("crm_stages");
    expect(db.etapas.em()).toEqual(["p1", "p2"]);
    expect(db.etapas.ordens[0]).toEqual(["position", { ascending: true }]);
  });

  it("builds the same envelope with type `funis` and stages nested in their pipelines", async () => {
    dbWithTwoReads(PIPELINES, STAGES);

    const res = await GET(request());
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.formato).toBe("respostas-rapidas.blueprint");
    expect(body.versao).toBe(1);
    expect(body.tipo).toBe("funis");
    expect(typeof body.gerado_em).toBe("string");

    expect(body.itens.map((item: Row) => item.nome)).toEqual(["Clínica", "Follow-up"]);
    expect(Object.keys(body.itens[0]).sort()).toEqual(["descricao", "etapas", "nome"]);
    expect(body.itens[0].etapas.map((stage: Row) => stage.nome)).toEqual(["New", "Won"]);
    expect(body.itens[1].etapas.map((stage: Row) => stage.nome)).toEqual(["Waiting"]);
    // No source ID, slug, or numeric position.
    const text = JSON.stringify(body);
    expect(text).not.toContain("pipeline_id");
    expect(text).not.toContain("\"position\"");
    expect(text).not.toContain("\"id\"");
  });

  it("the importer reads the exported file with stages in the same order", async () => {
    dbWithTwoReads(PIPELINES, STAGES);

    const body = await (await GET(request())).json();
    const parsed = lerBlueprintDeFunis(JSON.parse(JSON.stringify(body)));

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.itens[0]!.etapas.map((stage) => stage.nome)).toEqual(["New", "Won"]);
    expect(parsed.itens[0]!.etapas[1]).toMatchObject({ is_won: true, is_lost: false });
  });

  it("downloads as funis-AAAA-MM-DD.json without caching", async () => {
    dbWithTwoReads(PIPELINES, STAGES);

    const res = await GET(request());

    expect(res.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toMatch(
      /^attachment; filename="funis-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("organization without pipelines returns 409 and does not produce an empty file", async () => {
    dbWithTwoReads([], []);

    const res = await GET(request());

    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("state_conflict");
    expect(res.headers.get("Content-Disposition")).toBeNull();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("rejects a pipeline without active stages so importing cannot create an unusable board", async () => {
    // The read returns no stages for `p2`; all its stages are archived.
    dbWithTwoReads(PIPELINES, [STAGES[0]!, STAGES[1]!]);

    const res = await GET(request());

    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toMatch(/There's a pipeline without active stages in this organization, and the pipelines blueprint doesn't create a board without columns\./);
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("above the limit → returns 409 stating the limit without an export audit", async () => {
    const pipelines = Array.from({ length: TETO_DE_ITENS_DO_BLUEPRINT + 1 }, (_, i) => ({
      id: `p${i}`,
      name: `Funil ${i}`,
      description: null,
      position: (i + 1) * 1000,
    }));
    dbWithTwoReads(pipelines, []);

    const res = await GET(request());

    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toContain(String(TETO_DE_ITENS_DO_BLUEPRINT));
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("audits pipeline and stage counts without recording names", async () => {
    dbWithTwoReads(PIPELINES, STAGES);

    await GET(request());

    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "pipeline.exported",
        organizationId: ORG,
        resourceType: "crm_pipeline",
        metadata: expect.objectContaining({ total: 2, etapas: 3 }),
      }),
    );
    const recorded = JSON.stringify(h.audit.mock.calls[0]?.[0]);
    expect(recorded).not.toContain("Clínica");
    expect(recorded).not.toContain("Waiting");
  });

  it("forwards the requireRole rejection without querying the database", async () => {
    h.guard.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), {
        status: 403,
      }),
    });

    const res = await GET(request());

    expect(res.status).toBe(403);
    expect(h.from).not.toHaveBeenCalled();
  });
});
