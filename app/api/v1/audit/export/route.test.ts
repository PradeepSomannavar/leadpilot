import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const ACTOR_A = "11111111-1111-4111-8111-111111111111";
const ACTOR_B = "33333333-3333-4333-8333-333333333333";
const URL_BASE = "http://localhost/api/v1/audit/export";

/** `max_rows = 1000` do PostgREST. */
const MAX_ROWS = 1000;
const EXPORT_CAP = 10_000;

type Row = Record<string, unknown>;

interface QueryLog {
  tabela: string;
  filtros: Array<[string, unknown]>;
  ordens: string[];
  faixas: Array<[number, number]>;
  contou: boolean;
}

function fakeSupabase(
  dataByTable: Record<string, Row[]>,
  maxRows = MAX_ROWS,
  afterFirstPage?: () => void,
) {
  const queries: QueryLog[] = [];
  let pagesRead = 0;

  const client = {
    from(table: string) {
      const record: QueryLog = { tabela: table, filtros: [], ordens: [], faixas: [], contou: false };
      queries.push(record);

      const filters: Array<(row: Row) => boolean> = [];
      const orders: Array<{ coluna: string; asc: boolean }> = [];
      let requestedCount = false;

      const run = (range: [number, number] | null) => {
        const base = (dataByTable[table] ?? []).filter((l) => filters.every((f) => f(l)));
        base.sort((a, b) => {
          for (const order of orders) {
            const av = String(a[order.coluna]);
            const bv = String(b[order.coluna]);
            if (av === bv) continue;
            return (av < bv ? -1 : 1) * (order.asc ? 1 : -1);
          }
          return 0;
        });
        const pageRows = range ? base.slice(range[0], range[1] + 1) : base;
        const response = {
          data: pageRows.slice(0, maxRows),
          count: requestedCount ? base.length : null,
          error: null,
        } as const;
        pagesRead++;
        if (pagesRead === 1) afterFirstPage?.();
        return response;
      };

      const builder: Record<string, unknown> = {};
      builder.select = (_columns: string, options?: { count?: string }) => {
        requestedCount = options?.count === "exact";
        record.contou = requestedCount;
        return builder;
      };
      builder.eq = (column: string, value: unknown) => {
        record.filtros.push([column, value]);
        filters.push((l) => !(column in l) || l[column] === value);
        return builder;
      };
      builder.ilike = (column: string, pattern: string) => {
        record.filtros.push([`${column} ilike`, pattern]);
        const target = pattern.replace(/%/g, "").toLowerCase();
        filters.push((l) => String(l[column] ?? "").toLowerCase().includes(target));
        return builder;
      };
      builder.gte = (column: string, value: unknown) => {
        record.filtros.push([`${column} >=`, value]);
        filters.push((l) => l[column] !== null && l[column] !== undefined && String(l[column]) >= String(value));
        return builder;
      };
      builder.lte = (column: string, value: unknown) => {
        record.filtros.push([`${column} <=`, value]);
        filters.push((l) => l[column] !== null && l[column] !== undefined && String(l[column]) <= String(value));
        return builder;
      };
      builder.or = (expression: string) => {
        const match = /^(\w+)\.lt\.(.+),and\(\1\.eq\.\2,(\w+)\.lt\.(.+)\)$/.exec(expression);
        if (!match) throw new Error(`Filtro não implementado no dublê: ${expression}`);
        const [, column, value, tiebreaker, id] = match;
        filters.push((row) =>
          String(row[column!]) < value! ||
          (String(row[column!]) === value && String(row[tiebreaker!]) < id!),
        );
        return builder;
      };
      builder.order = (column: string, options: { ascending: boolean }) => {
        record.ordens.push(column);
        orders.push({ coluna: column, asc: options.ascending });
        return builder;
      };
      builder.range = (start: number, end: number) => {
        record.faixas.push([start, end]);
        return Promise.resolve(run([start, end]));
      };
      // The path for a caller that does NOT paginate (and the sabotage path): also capped.
      builder.limit = (n: number) => {
        const response = run(null);
        return Promise.resolve({ ...response, data: (response.data ?? []).slice(0, Math.min(n, maxRows)) });
      };
      return builder;
    },
  };
  return { consultas: queries, client };
}

function makeAuditRow(i: number, overrides: Row = {}): Row {
  const n = String(i).padStart(6, "0");
  return {
    id: `aud-${n}`,
    created_at: new Date(Date.UTC(2026, 8, 1) + i * 1000).toISOString(),
    actor_user_id: ACTOR_A,
    action: "contact.created",
    resource_type: "contact",
    resource_id: null,
    request_id: null,
    actor_ip: null,
    metadata: { n },
    ...overrides,
  };
}

function makeUser(): AuthUser {
  return {
    id: ACTOR_A,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en",
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "manager" }],
  } as AuthUser;
}

async function callExport(url = URL_BASE): Promise<Response> {
  const { GET } = await import("./route");
  return GET(new NextRequest(url));
}

/** CSV DATA rows (excluding the header). */
function csvDataRows(csv: string): string[] {
  const rows = csv.trimEnd().split("\n");
  return rows.slice(1);
}

beforeEach(() => {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: makeUser(),
    org: { orgId: ORG_ID, name: "Org", role: "manager" },
  } as never);
});

describe("a cell the spreadsheet would read as a formula", () => {
  it("text inside metadata that becomes a cell in pt-BR Excel is quoted; the JSON remains readable", async () => {
    const rows = [makeAuditRow(1, { metadata: { nome: "x;=1+1", v: [1, -2] } })];
    const { client } = fakeSupabase({ api_audit_log: rows });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const csv = await (await callExport()).text();
    const [row] = csvDataRows(csv);

    expect(row).toContain(`""x;'=1+1""`);
    expect(row).toContain("[1,-2]");
  });
});

describe("the audit CSV reads beyond 1,000", () => {
  it("a new event between pages neither repeats a row nor drops the oldest one", async () => {
    const rows = Array.from({ length: 2000 }, (_, k) => makeAuditRow(k + 1));
    const expectedIds = rows.map((row) => row.id).reverse();
    const { client } = fakeSupabase(
      { api_audit_log: rows },
      MAX_ROWS,
      () => rows.push(makeAuditRow(2001)),
    );
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await callExport();
    const ids = csvDataRows(await res.text()).map((row) => row.split(",")[0]);

    expect(res.status).toBe(200);
    expect(ids).toHaveLength(2000);
    expect(new Set(ids).size).toBe(2000);
    expect(ids).toEqual(expectedIds);
  });

  it("the ID tiebreaker keeps every event with the same date", async () => {
    const rows = Array.from({ length: 1500 }, (_, k) =>
      makeAuditRow(k + 1, { created_at: "2026-11-12T10:00:00.000Z" }),
    );
    const { client } = fakeSupabase({ api_audit_log: rows });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const ids = csvDataRows(await (await callExport()).text()).map((row) => row.split(",")[0]);

    expect(ids).toEqual(rows.map((row) => row.id).reverse());
  });

  it("⭐ 2,500 records come out whole (previously: 1,000 silently)", async () => {
    const rows = Array.from({ length: 2500 }, (_, k) => makeAuditRow(k + 1));
    const { consultas: queries, client } = fakeSupabase({ api_audit_log: rows });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await callExport();
    const csv = await res.text();

    expect(res.status).toBe(200);
    expect(csvDataRows(csv), "o arquivo saiu com um décimo do que o cabeçalho promete").toHaveLength(2500);
    const auditQueries = queries.filter((c) => c.tabela === "api_audit_log");
    expect(auditQueries[0]!.ordens, "ordem estável: created_at e id").toEqual(["created_at", "id"]);
    expect(auditQueries.flatMap((c) => c.faixas)).toEqual([
      [0, 999],
      [0, 999],
      [0, 999],
    ]);
    expect(auditQueries[0]!.contou).toBe(true);
  });

  it("the 10,000 cap is still respected (reading stops there)", async () => {
    const rows = Array.from({ length: 15_000 }, (_, k) => makeAuditRow(k + 1));
    const { client } = fakeSupabase({ api_audit_log: rows });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const csv = await (await callExport()).text();

    expect(csvDataRows(csv)).toHaveLength(EXPORT_CAP);
  });

  it("filters survive pagination: `actor_id` returns only that actor, with more than 1,000 rows", async () => {
    const rows = [
      ...Array.from({ length: 1300 }, (_, k) => makeAuditRow(k + 1, { actor_user_id: ACTOR_A })),
      ...Array.from({ length: 1400 }, (_, k) => makeAuditRow(10_000 + k, { actor_user_id: ACTOR_B })),
    ];
    const { client } = fakeSupabase({ api_audit_log: rows });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const csv = await (await callExport(`${URL_BASE}?actor_id=${ACTOR_A}`)).text();

    const csvRows = csvDataRows(csv);
    expect(csvRows).toHaveLength(1300);
    expect(csvRows.every((row) => row.includes(ACTOR_A))).toBe(true);
    expect(csvRows.some((row) => row.includes(ACTOR_B))).toBe(false);
  });

  it("an installation with `max_rows` SMALLER than the page: a short page is not the end, and the cap stays at exactly 10,000", async () => {
    const rows = Array.from({ length: 15_000 }, (_, k) => makeAuditRow(k + 1));
    const { client } = fakeSupabase({ api_audit_log: rows }, 300);
    vi.mocked(createClient).mockResolvedValue(client as never);

    const csv = await (await callExport()).text();

    expect(csvDataRows(csv)).toHaveLength(EXPORT_CAP);
  });
});
