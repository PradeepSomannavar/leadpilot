import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import { hasNaN } from "@/lib/metrics/pipeline";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const WINDOW = "?from=2026-09-01T00:00:00.000Z&to=2026-10-01T00:00:00.000Z";
const URL = `http://localhost/api/v1/metrics/funil${WINDOW}`;

const MAX_ROWS = 1000;
/** The ceiling declared in the route: 5 pages of 1000 = 5000. */
const MAX_PAGES = 5;

function fakeUser(): AuthUser {
  return {
    id: USER_ID,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en",
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "manager" }],
  } as AuthUser;
}

type Row = Record<string, unknown>;
type RpcResult = { data: unknown; error: { message: string } | null };

function fakeSupabase(dataset: Record<string, Row[]>, rpc: RpcResult, errorAt?: string) {
  const queries: Array<{
    tabela: string;
    filtros: Array<[string, unknown]>;
    ordens: string[];
    faixas: Array<[number, number]>;
    contou: boolean;
  }> = [];

  const client = {
    from(table: string) {
      const record = {
        tabela: table,
        filtros: [] as Array<[string, unknown]>,
        ordens: [] as string[],
        faixas: [] as Array<[number, number]>,
        contou: false,
      };
      queries.push(record);

      const filters: Array<(row: Row) => boolean> = [];
      let pediuCount = false;

      const executar = (range: [number, number] | null): RpcResult & { count: number | null } => {
        if (errorAt === table) return { data: null, count: null, error: { message: "falhou" } };
        const base = (dataset[table] ?? []).filter((l) => filters.every((f) => f(l)));
        const slice = range ? base.slice(range[0], range[1] + 1) : base;
        return {
          data: slice.slice(0, MAX_ROWS),
          count: pediuCount ? base.length : null,
          error: null,
        };
      };

      const builder: Record<string, unknown> = {};
      builder.select = (_columns: string, options?: { count?: string }) => {
        pediuCount = options?.count === "exact";
        record.contou = pediuCount;
        return builder;
      };
      builder.eq = (column: string, value: unknown) => {
        record.filtros.push([column, value]);
        // A column missing from the dataset (e.g. a test `organization_id`) doesn't filter.
        filters.push((l) => !(column in l) || l[column] === value);
        return builder;
      };
      builder.gte = (column: string, value: unknown) => {
        record.filtros.push([`${column} >=`, value]);
        filters.push(
          (l) =>
            l[column] !== null && l[column] !== undefined && String(l[column]) >= String(value),
        );
        return builder;
      };
      builder.lt = (column: string, value: unknown) => {
        record.filtros.push([`${column} <`, value]);
        filters.push(
          (l) => l[column] !== null && l[column] !== undefined && String(l[column]) < String(value),
        );
        return builder;
      };
      builder.order = (column: string) => {
        record.ordens.push(column);
        return builder;
      };
      builder.range = (start: number, end: number) => {
        record.faixas.push([start, end]);
        return Promise.resolve(executar([start, end]));
      };
      // The path of whoever did NOT paginate (and the sabotage's): also cut at 1000.
      builder.limit = (n: number) => {
        const response = executar(null);
        return Promise.resolve({
          ...response,
          data: ((response.data as Row[] | null) ?? []).slice(0, Math.min(n, MAX_ROWS)),
        });
      };
      builder.then = (
        ok?: (v: RpcResult & { count: number | null }) => unknown,
        error?: (e: unknown) => unknown,
      ): Promise<unknown> => Promise.resolve(executar(null)).then(ok, error);
      return builder;
    },
    rpc: () => Promise.resolve(rpc),
  };
  return { consultas: queries, client };
}

const STAGES: Row[] = [
  { id: "A", name: "Contact", pipeline_id: "f1", position: 1 },
  { id: "B", name: "Proposal", pipeline_id: "f1", position: 2 },
];
const PIPELINES: Row[] = [{ id: "f1", name: "Sales", position: 1 }];
const RPC_OK: RpcResult = {
  data: { cliente: { turnos_p50: 6, turnos_p90: 12, descadastros: 2 } },
  error: null,
};

function lead(id: string, partial: Record<string, unknown>): Row {
  return {
    id,
    pipeline_id: "f1",
    stage_id: "A",
    status: "open",
    source: "instagram",
    value_cents: null,
    currency: null,
    created_at: "2026-09-10T12:00:00.000Z",
    closed_at: null,
    ...partial,
  };
}

function activity(leadId: string, when: string): Row {
  return {
    lead_id: leadId,
    payload: { from_stage_id: "A", to_stage_id: "B" },
    performed_at: when,
  };
}

/** Happy fixture: 4 were born in A, 3 moved to B; 2 wins closed. */
function happyDataset(): Record<string, Row[]> {
  return {
    crm_lead_activities: [
      activity("l1", "2026-09-12T10:00:00.000Z"),
      activity("l2", "2026-09-13T10:00:00.000Z"),
      activity("l3", "2026-09-14T10:00:00.000Z"),
    ],
    crm_leads: [
      lead("l1", { stage_id: "B" }),
      lead("l2", { stage_id: "B" }),
      lead("l3", { stage_id: "B" }),
      lead("l4", { stage_id: "A" }),
      lead("g1", {
        status: "won",
        stage_id: "W",
        source: "site",
        value_cents: 120_00,
        currency: "BRL",
        created_at: "2026-09-01T00:00:00.000Z",
        closed_at: "2026-09-03T00:00:00.000Z",
      }),
      // g1 and g2 appear in BOTH reads (created and closed in the window): the
      // result is joined by id, so the source can't count them twice.
      lead("g2", {
        status: "won",
        stage_id: "W",
        source: "site",
        value_cents: 90_00,
        currency: "BRL",
        created_at: "2026-09-01T00:00:00.000Z",
        closed_at: "2026-09-05T00:00:00.000Z",
      }),
    ],
    crm_stages: STAGES,
    crm_pipelines: PIPELINES,
  };
}

async function call(): Promise<Response> {
  const { GET } = await import("./route");
  return GET(new NextRequest(URL));
}

function allowed(): void {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: fakeUser(),
    org: { orgId: ORG_ID, name: "Org", role: "manager" },
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/metrics/funil", () => {
  it("returns conversion with sample, median days and win × loss by source", async () => {
    allowed();
    const { consultas: queries, client } = fakeSupabase(happyDataset(), RPC_OK);
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call();
    expect(res.status).toBe(200);
    const body = ((await res.json()) as { data: Record<string, unknown> }).data;

    const conversion = body.conversao as {
      etapas: Array<{
        etapa: { id: string };
        entraram: number;
        passaram: number;
        taxa: number | null;
        amostra: number;
      }>;
    };
    const a = conversion.etapas.find((l) => l.etapa.id === "A");
    expect(a?.entraram).toBe(4);
    expect(a?.passaram).toBe(3);
    expect(a?.taxa).toBe(0.75);
    expect(a?.amostra).toBe(4);

    const days = body.dias_ate_fechar as {
      medida: string;
      mediana: number | null;
      amostra: number;
    };
    expect(days.medida).toBe("mediana");
    expect(days.mediana).toBe(3);
    expect(days.amostra).toBe(2);

    const origem = body.origem as {
      linhas: Array<{ origem: string; status: string; quantidade: number; por_moeda: unknown[] }>;
      valor_por_moeda: boolean;
    };
    expect(origem.valor_por_moeda).toBe(true);
    expect(origem.linhas.map((l) => `${l.origem}:${l.status}`)).toEqual([
      "instagram:open",
      "site:won",
    ]);
    // Dedup: g1 came from BOTH reads and counts only once.
    expect(origem.linhas.find((l) => l.status === "won")?.quantidade).toBe(2);
    expect(origem.linhas.find((l) => l.status === "won")?.por_moeda).toEqual([
      { moeda: "BRL", quantidade: 2, valor_cents: 210_00 },
    ]);

    const counter = body.contra_metrica as {
      turnos: { p50: number | null } | null;
      opt_outs: { quantidade: number | null } | null;
      nota: string;
    };
    expect(counter.turnos?.p50).toBe(6);
    expect(counter.opt_outs?.quantidade).toBe(2);
    expect(counter.nota).toContain("the conversion rate is published together with the cost of pushing it — turns until the outcome and opt-outs.");

    expect(body.truncado).toBe(false);
    expect(body.vazio).toBeNull();
    expect(hasNaN(body)).toBe(false);

    // Window applied in ALL reads, with the right column in each.
    const activities = queries.find((c) => c.tabela === "crm_lead_activities");
    expect(activities?.filtros).toEqual([
      ["organization_id", ORG_ID],
      ["type", "stage_changed"],
      ["performed_at >=", "2026-09-01T00:00:00.000Z"],
      ["performed_at <", "2026-10-01T00:00:00.000Z"],
    ]);
    const leads = queries.filter((c) => c.tabela === "crm_leads");
    expect(leads).toHaveLength(2);
    expect(leads[0]?.filtros.map((f) => f[0])).toEqual([
      "organization_id",
      "created_at >=",
      "created_at <",
    ]);
    expect(leads[1]?.filtros.map((f) => f[0])).toEqual([
      "organization_id",
      "closed_at >=",
      "closed_at <",
    ]);
    expect(queries).toHaveLength(5);
  });

  it("reads all 1,200 rows despite PostgREST's 1,000 ceiling (issue #2548)", async () => {
    allowed();
    const N = 1200;
    const { consultas: queries, client } = fakeSupabase(
      {
        crm_lead_activities: Array.from({ length: N }, (_, i) =>
          activity(`x${i}`, "2026-09-12T10:00:00.000Z"),
        ),
        crm_leads: Array.from({ length: N }, (_, i) => lead(`x${i}`, { stage_id: "B" })),
        crm_stages: STAGES,
        crm_pipelines: PIPELINES,
      },
      RPC_OK,
    );
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call();
    expect(res.status).toBe(200);
    const body = ((await res.json()) as { data: Record<string, unknown> }).data;

    // With `.limit(LIMIT)` this would be 1000 (the server cuts at max_rows).
    const conversion = body.conversao as {
      etapas: Array<{ etapa: { id: string }; entraram: number; passaram: number }>;
    };
    const a = conversion.etapas.find((l) => l.etapa.id === "A");
    expect(a?.entraram).toBe(N);
    expect(a?.passaram).toBe(N);
    // Page 2 came back SHORT (200 rows) and still isn't the end: the end came from the count.
    expect(body.truncado).toBe(false);
    expect(hasNaN(body)).toBe(false);

    const pages = queries
      .filter((c) => c.tabela === "crm_lead_activities")
      .map((c) => c.faixas[0]);
    expect(pages).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
    const orders = queries.filter((c) => c.tabela === "crm_lead_activities").map((c) => c.ordens);
    expect(orders).toEqual([
      ["performed_at", "id"],
      ["performed_at", "id"],
    ]);
    // Exact `count` ONLY on the first page — it's what proves the end.
    expect(
      queries.filter((c) => c.tabela === "crm_lead_activities").map((c) => c.contou),
    ).toEqual([true, false]);

    const created = queries.filter(
      (c) => c.tabela === "crm_leads" && c.filtros.some((f) => f[0] === "created_at >="),
    );
    expect(created.map((c) => c.faixas[0])).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
    expect(created.map((c) => c.ordens[0])).toEqual(["created_at", "created_at"]);
    const closed = queries.filter(
      (c) => c.tabela === "crm_leads" && c.filtros.some((f) => f[0] === "closed_at >="),
    );
    expect(closed).toHaveLength(1);
    expect(closed[0]?.ordens).toEqual(["closed_at", "id"]);
  });

  it("above the 5,000-row ceiling responds truncado: true", async () => {
    allowed();
    const N = MAX_PAGES * 1000 + 1;
    const { consultas: queries, client } = fakeSupabase(
      {
        crm_lead_activities: Array.from({ length: N }, (_, i) =>
          activity(`x${i}`, "2026-09-12T10:00:00.000Z"),
        ),
        crm_leads: [lead("x0", { stage_id: "B" })],
        crm_stages: STAGES,
        crm_pipelines: PIPELINES,
      },
      RPC_OK,
    );
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call();
    expect(res.status).toBe(200);
    const body = ((await res.json()) as { data: Record<string, unknown> }).data;

    expect(body.truncado).toBe(true);
    const pages = queries
      .filter((c) => c.tabela === "crm_lead_activities")
      .map((c) => c.faixas[0]);
    expect(pages).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
      [3000, 3999],
      [4000, 4999],
    ]);
  });

  it("an error in one of the paginated reads becomes 500 pointing at the table", async () => {
    allowed();
    const { client } = fakeSupabase({ crm_lead_activities: [] }, RPC_OK, "crm_leads");
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call();
    expect(res.status).toBe(500);
    const error = (await res.json()) as { error: { code?: string; message: string } };
    expect(error.error.message).toContain("crm_leads");
  });

  it("counts the transition written as { de, para } (agent, handoff, schedule)", async () => {
    allowed();
    const queue = happyDataset();
    // l3 moved by the AI: lib/leads/agent-stage-sync.ts writes `{ de, para }`.
    queue.crm_lead_activities = [
      activity("l1", "2026-09-12T10:00:00.000Z"),
      activity("l2", "2026-09-13T10:00:00.000Z"),
      {
        lead_id: "l3",
        payload: { passo_do_agente: "qualificou", de: "A", para: "B" },
        performed_at: "2026-09-14T10:00:00.000Z",
      },
    ];
    const { client } = fakeSupabase(queue, RPC_OK);
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call();
    expect(res.status).toBe(200);
    const body = ((await res.json()) as { data: Record<string, unknown> }).data;
    const conversion = body.conversao as {
      etapas: Array<{
        etapa: { id: string };
        entraram: number;
        passaram: number;
        taxa: number | null;
      }>;
    };
    const a = conversion.etapas.find((l) => l.etapa.id === "A");
    expect(a?.passaram).toBe(3);
    expect(a?.taxa).toBe(0.75);
  });

  it("no data at all: returns empty explaining, with null numbers and no NaN", async () => {
    allowed();
    const { client } = fakeSupabase(
      {
        crm_lead_activities: [],
        crm_leads: [],
        crm_stages: STAGES,
        crm_pipelines: PIPELINES,
      },
      { data: { cliente: { turnos_p50: null, turnos_p90: null, descadastros: 0 } }, error: null },
    );
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call();
    expect(res.status).toBe(200);
    const body = ((await res.json()) as { data: Record<string, unknown> }).data;

    const empty = body.vazio as { motivo: string } | null;
    expect(empty?.motivo).toContain("This is 'no data', not 'zero conversion' — the rate stays null until a sample arrives.");
    expect((body.conversao as { etapas: unknown[] }).etapas).toEqual([]);
    expect((body.dias_ate_fechar as { mediana: number | null }).mediana).toBeNull();
    expect((body.origem as { linhas: unknown[] }).linhas).toEqual([]);
    expect(hasNaN(body)).toBe(false);
  });

  it("a counter-metric RPC failure doesn't bring the route down: it comes null with the reason", async () => {
    allowed();
    const { client } = fakeSupabase(
      {
        crm_lead_activities: [],
        crm_leads: [],
        crm_stages: STAGES,
        crm_pipelines: PIPELINES,
      },
      { data: null, error: { message: "RPC indisponível" } },
    );
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call();
    expect(res.status).toBe(200);
    const body = ((await res.json()) as { data: Record<string, unknown> }).data;
    const counter = body.contra_metrica as { turnos: unknown; nota: string };
    expect(counter.turnos).toBeNull();
    expect(counter.nota).toContain("Counter-metric not measured in this response:");
    expect(hasNaN(body)).toBe(false);
  });

  // ─── The two parts of the period (slice 2, item 1, of #3602) ──────────────

  it("returns one-off sold (R$ 3,000) and new recurrence (R$ 500/month) SEPARATED", async () => {
    allowed();
    const dataset = happyDataset();
    dataset.crm_leads = [
      lead("g1", {
        status: "won",
        stage_id: "W",
        source: "site",
        value_cents: 300_000,
        recurring_value_cents: 50_000,
        recurring_period: "monthly",
        currency: "BRL",
        created_at: "2026-09-01T00:00:00.000Z",
        closed_at: "2026-09-03T00:00:00.000Z",
      }),
      // The window's second win has no recurrence: it enters the one-off.
      lead("g2", {
        status: "won",
        stage_id: "W",
        source: "site",
        value_cents: null,
        currency: "BRL",
        created_at: "2026-09-01T00:00:00.000Z",
        closed_at: "2026-09-05T00:00:00.000Z",
      }),
    ];
    const { client } = fakeSupabase(dataset, RPC_OK);
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call();
    expect(res.status).toBe(200);
    const body = ((await res.json()) as { data: Record<string, unknown> }).data;

    // Before the fix the block didn't exist: the source matrix summed only
    // `value_cents` and the month's new recurrence didn't appear in any number.
    expect(body).toHaveProperty("valores_do_periodo");

    const values = body.valores_do_periodo as {
      moeda: string | null;
      moeda_mista: boolean;
      unico: { centavos: number | null; negocios: number };
      recorrente_mensal: { centavos: number | null; negocios: number };
      negocios_com_recorrencia: number;
      truncado: boolean;
    };
    expect(values.unico.centavos).toBe(300_000);
    expect(values.unico.negocios).toBe(2);
    expect(values.recorrente_mensal.centavos).toBe(50_000);
    expect(values.recorrente_mensal.negocios).toBe(1);
    expect(values.negocios_com_recorrencia).toBe(1);
    expect(values.moeda).toBe("BRL");
    expect(values.truncado).toBe(false);

    // The boundary: nothing summed — neither field nor value.
    expect(values).not.toHaveProperty("total");
    expect(values).not.toHaveProperty("total_centavos");
    expect(JSON.stringify(body)).not.toContain("350000");
    expect(hasNaN(body)).toBe(false);
  });

  it("backward compatible: without recurrence the one-off is the usual and the recurrence is zero", async () => {
    allowed();
    const { client } = fakeSupabase(happyDataset(), RPC_OK);
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call();
    const body = ((await res.json()) as { data: Record<string, unknown> }).data;
    const values = body.valores_do_periodo as {
      unico: { centavos: number | null; negocios: number };
      recorrente_mensal: { centavos: number | null; negocios: number };
      negocios_com_recorrencia: number;
    };
    // The happy fixture sums 120.00 + 90.00 across the two wins — the same number
    // the source matrix already showed. Nothing changes for whoever doesn't use the field.
    expect(values.unico.centavos).toBe(210_00);
    expect(values.unico.negocios).toBe(2);
    expect(values.recorrente_mensal.centavos).toBe(0);
    expect(values.recorrente_mensal.negocios).toBe(0);
    expect(values.negocios_com_recorrencia).toBe(0);
  });

  it("period respected: a win OUTSIDE the window counts in neither of the two parts", async () => {
    allowed();
    const dataset = happyDataset();
    dataset.crm_leads = [
      lead("g4", {
        status: "won",
        stage_id: "W",
        source: "site",
        value_cents: 300_000,
        recurring_value_cents: 50_000,
        recurring_period: "monthly",
        currency: "BRL",
        created_at: "2026-08-01T00:00:00.000Z",
        closed_at: "2026-08-31T23:00:00.000Z",
      }),
      lead("g1", {
        status: "won",
        stage_id: "W",
        source: "site",
        value_cents: 200_000,
        currency: "BRL",
        created_at: "2026-09-01T00:00:00.000Z",
        closed_at: "2026-09-10T00:00:00.000Z",
      }),
    ];
    const { client } = fakeSupabase(dataset, RPC_OK);
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call();
    const body = ((await res.json()) as { data: Record<string, unknown> }).data;
    const values = body.valores_do_periodo as {
      unico: { centavos: number | null; negocios: number };
      recorrente_mensal: { centavos: number | null };
      negocios_com_recorrencia: number;
    };
    expect(values.unico.centavos).toBe(200_000);
    expect(values.unico.negocios).toBe(1);
    expect(values.recorrente_mensal.centavos).toBe(0);
    expect(values.negocios_com_recorrencia).toBe(0);
  });

  it("read refused for a non-agent", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden_role", "Papel insuficiente.", 403, {}),
    } as never);

    const { GET } = await import("./route");
    const res = await GET(new NextRequest(URL));
    expect(res.status).toBe(403);
    expect(createClient).not.toHaveBeenCalled();
  });
});
