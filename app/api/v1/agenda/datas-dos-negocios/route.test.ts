// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

import { GET } from "./route";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "11111111-1111-4111-8111-111111111111";
const PIPELINE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const STAGE = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

type Row = Record<string, unknown> & { id: string };

function fakeDb({
  pipelines,
  stages = [],
  leads = [],
}: {
  pipelines: Row[];
  stages?: Row[];
  leads?: Row[];
}) {
  type Filter = { op: string; coluna: string; valor: unknown };
  const queries: Array<{ tabela: string; filtros: Filter[] }> = [];

  function valueFrom(row: Row, column: string): unknown {
    const path = /^([a-z_]+)->>([a-z0-9_]+)$/i.exec(column);
    if (path) {
      const object = row[path[1]!];
      return object && typeof object === "object"
        ? (object as Record<string, unknown>)[path[2]!]
        : undefined;
    }
    return row[column];
  }

  function matches(row: Row, { op, coluna: column, valor: value }: Filter): boolean {
    if (op === "or") return orParts(String(value)).some((part) => condition(row, part));
    const current = valueFrom(row, column);
    if (op === "eq") return current === value;
    if (op === "neq") return current !== value;
    if (op === "not") return current !== null && current !== undefined;
    // As in SQL, comparisons with NULL are not true.
    if (current === null || current === undefined) return false;
    if (op === "gte") return String(current) >= String(value);
    if (op === "lte") return String(current) <= String(value);
    if (op === "lt") return String(current) < String(value);
    throw new Error(`filtro desconhecido: ${op}`);
  }

  /** `a.gte.x,and(b.gte.x,b.lt.y)`: the part of the `or` syntax used by the route. */
  function orParts(text: string): string[] {
    return text.match(/and\([^)]*\)|[^,]+/g) ?? [];
  }

  function condition(row: Row, text: string): boolean {
    const all = /^and\((.*)\)$/.exec(text);
    if (all) return orParts(all[1]!).every((part) => condition(row, part));
    const simple = /^(.+?)\.(gte|lt)\.(.+)$/.exec(text);
    if (!simple) throw new Error(`or não entendido: ${text}`);
    return matches(row, { op: simple[2]!, coluna: simple[1]!, valor: simple[3]! });
  }

  function table(entityName: string) {
    const rows = entityName === "crm_pipelines" ? pipelines : entityName === "crm_stages" ? stages : leads;
    const filters: Filter[] = [];
    const sortOrder: string[] = [];
    let readLimit = Number.POSITIVE_INFINITY;
    queries.push({ tabela: entityName, filtros: filters });

    const result = () => {
      const achadas = rows.filter((row) => filters.every((activeFilter) => matches(row, activeFilter)));
      const ordenadas = sortOrder.length
        ? [...achadas].sort((x, y) => {
            for (const column of sortOrder) {
              const [a, b] = [String(valueFrom(x, column)), String(valueFrom(y, column))];
              if (a !== b) return a < b ? -1 : 1;
            }
            return 0;
          })
        : achadas;
      return { data: ordenadas.slice(0, readLimit), error: null };
    };

    const q = {
      select: () => q,
      eq: (column: string, value: unknown) => {
        filters.push({ op: "eq", coluna: column, valor: value });
        return q;
      },
      neq: (column: string, value: unknown) => {
        filters.push({ op: "neq", coluna: column, valor: value });
        return q;
      },
      not: (column: string, _operador: string, value: unknown) => {
        filters.push({ op: "not", coluna: column, valor: value });
        return q;
      },
      gte: (column: string, value: unknown) => {
        filters.push({ op: "gte", coluna: column, valor: value });
        return q;
      },
      lte: (column: string, value: unknown) => {
        filters.push({ op: "lte", coluna: column, valor: value });
        return q;
      },
      lt: (column: string, value: unknown) => {
        filters.push({ op: "lt", coluna: column, valor: value });
        return q;
      },
      or: (value: string) => {
        filters.push({ op: "or", coluna: "", valor: value });
        return q;
      },
      order: (column: string) => {
        sortOrder.push(column);
        return q;
      },
      limit: (n: number) => {
        readLimit = n;
        return q;
      },
      maybeSingle: async () => {
        const { data } = result();
        return { data: data[0] ?? null, error: null };
      },
      then: (resolver: (value: unknown) => unknown) => Promise.resolve(result()).then(resolver),
    };
    return q;
  }

  return { cliente: { from: table } as never, consultas: queries };
}

function pipelineWithDates() {
  return {
    id: PIPELINE,
    // The query filters by organization in ADDITION to ID: without this column,
    // the stub would return 404 and the test would measure the wrong thing.
    organization_id: ORG,
    name: "Viagens",
    settings: {
      fields: [
        { key: "data_inicio", label: "Embarque", type: "date" },
        { key: "data_fim", label: "Follow-up", type: "date" },
        { key: "observacoes", label: "Notes", type: "textarea" },
      ],
    },
  } as Row;
}

function req(query: Record<string, string>) {
  const url = new URL("http://localhost/api/v1/agenda/datas-dos-negocios");
  for (const [fieldKey, value] of Object.entries(query)) url.searchParams.set(fieldKey, value);
  return new NextRequest(url);
}

const BASE_QUERY = {
  pipeline_id: PIPELINE,
  campo: "data_inicio",
  de: "2026-03-09",
  ate: "2026-03-15",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt-BR" },
    org: { orgId: ORG },
  } as never);
});

describe("GET /api/v1/agenda/datas-dos-negocios", () => {
  it("uses the SAME role baseline as pipeline reads: viewer in crm_leads", async () => {
    vi.mocked(createClient).mockResolvedValue(fakeDb({ pipelines: [pipelineWithDates()] }).cliente);

    await GET(req(BASE_QUERY));

    expect(requireRole).toHaveBeenCalledWith("viewer", expect.objectContaining({ resource: "crm_leads" }));
  });

  it("without permission, returns requireRole's response — the route does not create a side door", async () => {
    const recusa = new Response("negado", { status: 403 });
    vi.mocked(requireRole).mockResolvedValue({ ok: false, response: recusa } as never);

    const res = await GET(req(BASE_QUERY));

    expect(res.status).toBe(403);
    // No database access: a rejected query must not run.
    expect(createClient).not.toHaveBeenCalled();
  });

  it("the deal appears on the field's date with the field label", async () => {
    const { cliente: client } = fakeDb({
      pipelines: [pipelineWithDates()],
      stages: [{ id: STAGE, name: "Reservado", organization_id: ORG, pipeline_id: PIPELINE }],
      leads: [
        {
          id: "lead-1",
          title: "Família Prado — Gramado",
          organization_id: ORG,
          pipeline_id: PIPELINE,
          stage_id: STAGE,
          status: "open",
          custom_fields: { data_inicio: "2026-03-10", data_fim: "2026-03-15" },
        },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(client);

    const res = await GET(req(BASE_QUERY));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.itens).toHaveLength(1);
    expect(body.data.itens[0]).toMatchObject({
      dia: "2026-03-10",
      rotulos: ["Embarque"],
      negocio: { id: "lead-1", titulo: "Família Prado — Gramado", etapaNome: "Reservado" },
    });
    expect(body.data.truncado).toBe(false);
  });

  it("a deal WITHOUT a date is omitted, even when returned by the database", async () => {
    const { cliente: client } = fakeDb({
      pipelines: [pipelineWithDates()],
      stages: [{ id: STAGE, name: "Reservado", organization_id: ORG, pipeline_id: PIPELINE }],
      leads: [
        {
          id: "lead-sem-data",
          title: "Sem data",
          organization_id: ORG,
          pipeline_id: PIPELINE,
          stage_id: STAGE,
          status: "open",
          custom_fields: {},
        },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(client);

    const body = await (await GET(req(BASE_QUERY))).json();

    // Defense in depth: `where` already filters, and the pure module filters
    // again — the day-range rule, not the database, handles this issue.
    expect(body.data.itens).toEqual([]);
  });

  it("the query is scoped to this organization AND pipeline — RLS is a baseline, not the scope", async () => {
    const { cliente: client, consultas: queries } = fakeDb({
      pipelines: [pipelineWithDates()],
      stages: [{ id: STAGE, name: "Reservado", organization_id: ORG, pipeline_id: PIPELINE }],
      leads: [],
    });
    vi.mocked(createClient).mockResolvedValue(client);

    await GET(req(BASE_QUERY));

    const leads = queries.find((c) => c.tabela === "crm_leads")!;
    expect(leads.filtros).toContainEqual({ op: "eq", coluna: "organization_id", valor: ORG });
    expect(leads.filtros).toContainEqual({ op: "eq", coluna: "pipeline_id", valor: PIPELINE });
    // The date filter is also in WHERE: scanning the whole pipeline to render
    // one week is what #3172 measured at 19 seconds.
    const dateFilters = leads.filtros.filter((f) => f.coluna === "custom_fields->>data_inicio");
    expect(dateFilters.map((f) => f.op).sort()).toEqual(["gte", "lt", "not"]);
  });

  it("pipeline from ANOTHER organization: 404, not an empty list", async () => {
    const { cliente: client } = fakeDb({ pipelines: [{ ...pipelineWithDates(), organization_id: "outra" }] });
    vi.mocked(createClient).mockResolvedValue(client);

    const res = await GET(req(BASE_QUERY));

    expect(res.status).toBe(404);
  });

  it("field that is not a deal date: 422 campo_nao_e_data (decision (c))", async () => {
    const { cliente: client } = fakeDb({ pipelines: [pipelineWithDates()] });
    vi.mocked(createClient).mockResolvedValue(client);

    const res = await GET(req({ ...BASE_QUERY, campo: "observacoes" }));
    const body = await res.json();

    expect(res.status).toBe(422);
    expect(body.error.code).toBe("campo_nao_e_data");
  });

  it("date field removed from the pipeline: 422 so the screen can discard the selection", async () => {
    const withoutField = pipelineWithDates();
    withoutField.settings = { fields: [{ key: "data_fim", label: "Follow-up", type: "date" }] };
    const { cliente: client } = fakeDb({ pipelines: [withoutField] });
    vi.mocked(createClient).mockResolvedValue(client);

    const res = await GET(req(BASE_QUERY));
    const body = await res.json();

    expect(res.status).toBe(422);
    expect(body.error.code).toBe("campo_nao_e_data");
  });

  it("invalid period does not reach the database", async () => {
    const res = await GET(req({ ...BASE_QUERY, de: "2026-03-15", ate: "2026-03-09" }));
    const body = await res.json();

    expect(res.status).toBe(422);
    expect(body.error.code).toBe("validation_error");
    expect(createClient).not.toHaveBeenCalled();
  });

  it("impossible calendar date: 422 data_de_calendario_invalida without touching the database", async () => {
    for (const de of ["2026-02-31", "2026-13-01"]) {
      const res = await GET(req({ ...BASE_QUERY, de, ate: "2026-03-05" }));
      const body = await res.json();

      expect(res.status, `de=${de}`).toBe(422);
      expect(body.error.code, `de=${de}`).toBe("data_de_calendario_invalida");
    }
    expect(createClient).not.toHaveBeenCalled();
  });

  it("an impossible calendar date at the END of the period is also rejected", async () => {
    const res = await GET(req({ ...BASE_QUERY, de: "2026-03-01", ate: "2026-04-31" }));
    const body = await res.json();

    expect(res.status).toBe(422);
    expect(body.error.code).toBe("data_de_calendario_invalida");
    expect(createClient).not.toHaveBeenCalled();
  });

  it("2026-02-28 is a valid calendar date: 200", async () => {
    const { cliente: client } = fakeDb({ pipelines: [pipelineWithDates()], leads: [] });
    vi.mocked(createClient).mockResolvedValue(client);

    const res = await GET(req({ ...BASE_QUERY, de: "2026-02-28", ate: "2026-03-05" }));

    expect(res.status).toBe(200);
  });

  it("non-UUID pipeline_id: 422 validation_error without reaching PostgREST", async () => {
    const res = await GET(req({ ...BASE_QUERY, pipeline_id: "nao-e-uuid" }));
    const body = await res.json();

    expect(res.status).toBe(422);
    expect(body.error.code).toBe("validation_error");
    expect(createClient).not.toHaveBeenCalled();
  });

  it("an empty campo_fim counts as missing: this is a POINT layer, not an error", async () => {
    const { cliente: client } = fakeDb({ pipelines: [pipelineWithDates()], leads: [] });
    vi.mocked(createClient).mockResolvedValue(client);

    const res = await GET(req({ ...BASE_QUERY, campo_fim: "" }));

    expect(res.status).toBe(200);
  });

  it("a field containing PostgREST filter syntax is rejected BEFORE becoming a query", async () => {
    const res = await GET(req({ ...BASE_QUERY, campo: "data_inicio,status" }));
    const body = await res.json();

    expect(res.status).toBe(422);
    expect(body.error.code).toBe("validation_error");
    expect(createClient).not.toHaveBeenCalled();
  });

  it("with a second field, the start, middle, and end appear — the middle day has its own label", async () => {
    const { cliente: client } = fakeDb({
      pipelines: [pipelineWithDates()],
      stages: [{ id: STAGE, name: "Reservado", organization_id: ORG, pipeline_id: PIPELINE }],
      leads: [
        {
          id: "lead-1",
          title: "Família Prado — Gramado",
          organization_id: ORG,
          pipeline_id: PIPELINE,
          stage_id: STAGE,
          status: "open",
          custom_fields: { data_inicio: "2026-03-10", data_fim: "2026-03-12" },
        },
      ],
    });
    vi.mocked(createClient).mockResolvedValue(client);

    const body = await (await GET(req({ ...BASE_QUERY, campo_fim: "data_fim" }))).json();

    expect(body.data.itens.map((i: { dia: string; rotulos: string[] }) => [i.dia, i.rotulos[0]])).toEqual([
      ["2026-03-10", "Embarque"],
      // #3221: the day between the endpoints is no longer a gap in the grid.
      ["2026-03-11", "In progress"],
      ["2026-03-12", "Follow-up"],
    ]);
  });

  /** A deal in this pipeline, with the dates for the test case. */
  function deal(id: string, dateColumns: Record<string, unknown>): Row {
    return {
      id,
      title: id,
      organization_id: ORG,
      pipeline_id: PIPELINE,
      stage_id: STAGE,
      status: "open",
      custom_fields: dateColumns,
    };
  }

  /** Many deals dated in the previous year, appearing FIRST in physical order. */
  function older(count: number, dateColumns: Record<string, unknown>): Row[] {
    return Array.from({ length: count }, (_, i) =>
      deal(`antigo-${String(i).padStart(3, "0")}`, dateColumns),
    );
  }

  describe("large pipeline: the read limit must not swallow the date window", () => {
    it("one field: 600 older deals do not hide this week's deal", async () => {
      const { cliente: client } = fakeDb({
        pipelines: [pipelineWithDates()],
        leads: [
          ...older(600, { data_inicio: "2025-06-15" }),
          deal("da-semana", { data_inicio: "2026-03-10" }),
        ],
      });
      vi.mocked(createClient).mockResolvedValue(client);

      const body = await (await GET(req(BASE_QUERY))).json();

      expect(body.data.itens.map((i: { negocio: { id: string } }) => i.negocio.id)).toEqual([
        "da-semana",
      ]);
      expect(body.data.truncado).toBe(false);
    });

    it("two fields: deals spanning the week appear day by day, while older deals are excluded", async () => {
      const { cliente: client } = fakeDb({
        pipelines: [pipelineWithDates()],
        leads: [
          ...older(600, { data_inicio: "2025-06-15", data_fim: "2025-06-20" }),
          deal("so-a-volta", { data_inicio: "2026-02-20", data_fim: "2026-03-12" }),
          deal("so-a-ida", { data_inicio: "2026-03-10", data_fim: "2026-03-20" }),
        ],
      });
      vi.mocked(createClient).mockResolvedValue(client);

      const body = await (await GET(req({ ...BASE_QUERY, campo_fim: "data_fim" }))).json();

      expect(
        body.data.itens.map((i: { dia: string; negocio: { id: string } }) => [i.dia, i.negocio.id]),
      ).toEqual([
        ["2026-03-09", "so-a-volta"],
        ["2026-03-10", "so-a-ida"],
        ["2026-03-10", "so-a-volta"],
        ["2026-03-11", "so-a-ida"],
        ["2026-03-11", "so-a-volta"],
        ["2026-03-12", "so-a-ida"],
        ["2026-03-12", "so-a-volta"],
        ["2026-03-13", "so-a-ida"],
        ["2026-03-14", "so-a-ida"],
        ["2026-03-15", "so-a-ida"],
      ]);
      expect(body.data.truncado).toBe(false);
    });

    it("a timestamp on the window's final day is included", async () => {
      const { cliente: client } = fakeDb({
        pipelines: [pipelineWithDates()],
        leads: [deal("com-hora", { data_inicio: "2026-03-15T12:00:00Z" })],
      });
      vi.mocked(createClient).mockResolvedValue(client);

      const body = await (await GET(req(BASE_QUERY))).json();

      expect(body.data.itens.map((i: { dia: string }) => i.dia)).toEqual(["2026-03-15"]);
    });

    it("more in-window deals than the limit: truncates, regardless of physical row order", async () => {
      const inWindow = Array.from({ length: 510 }, (_, i) =>
        deal(`lead-${String(i).padStart(3, "0")}`, { data_inicio: "2026-03-10" }),
      ).reverse();
      const { cliente: client } = fakeDb({ pipelines: [pipelineWithDates()], leads: inWindow });
      vi.mocked(createClient).mockResolvedValue(client);

      const body = await (await GET(req(BASE_QUERY))).json();
      const ids = body.data.itens.map((i: { negocio: { id: string } }) => i.negocio.id);

      expect(body.data.truncado).toBe(true);
      expect(ids).toHaveLength(500);
      expect(ids[0]).toBe("lead-000");
      expect(ids[499]).toBe("lead-499");
    });
  });
});
