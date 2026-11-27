import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { requirePlatformAdmin } from "@/lib/auth/requirePlatformAdmin";
import { createAdminClient } from "@/lib/supabase/admin";

import { GET as exportar } from "./route";
import { GET as listar } from "../route";

vi.mock("@/lib/auth/requirePlatformAdmin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/requirePlatformAdmin")>()),
  requirePlatformAdmin: vi.fn(),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const USER = "11111111-1111-4111-8111-111111111111";
const URL_BASE = "http://localhost/api/v1/admin/tenants/export";

/** Same limit as the audit export — declared HERE, not imported from the route. */
const EXPORT_LIMIT = 10_000;
const HEADER =
  "id,slug,display_name,legal_name,cnpj,status,onboarded_at,suspended_at,created_at,user_count,conversations_count";

type Row = Record<string, unknown>;
type Predicate = (row: Row) => boolean;

/** Splits PostgREST `.or()` terms while respecting parentheses. */
function termos(expression: string): string[] {
  const parts: string[] = [];
  let current = "";
  let profundidade = 0;
  for (const character of expression) {
    if (character === "(") profundidade += 1;
    if (character === ")") profundidade -= 1;
    if (character === "," && profundidade === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += character;
  }
  if (current !== "") parts.push(current);
  return parts;
}

/** A `column::type.operator.value` term — the value may contain periods (ISO). */
function caseTerm(term: string, row: Row): boolean {
  const firstPeriod = term.indexOf(".");
  const typedColumn = term.slice(0, firstPeriod);
  const remaining = term.slice(firstPeriod + 1);
  const secondPeriod = remaining.indexOf(".");
  const operador = remaining.slice(0, secondPeriod);
  const value = remaining.slice(secondPeriod + 1);
  const column = typedColumn.split("::")[0] as string;
  const current = row[column];
  switch (operador) {
    case "eq":
      return current === value;
    case "lt":
      return String(current ?? "") < value;
    case "ilike": {
      const target = value.replace(/^%|%$/g, "").toLowerCase();
      return String(current ?? "").toLowerCase().includes(target);
    }
    default:
      return false;
  }
}

function matchesOrExpression(expression: string, row: Row): boolean {
  return termos(expression).some((term) => {
    if (term.startsWith("and(") && term.endsWith(")")) {
      return termos(term.slice(4, -1)).every((inner) => caseTerm(inner, row));
    }
    return caseTerm(term, row);
  });
}

function dubleAdmin(tables: Record<string, Row[]>) {
  function query(
    table: string,
    predicados: Predicate[] = [],
    orders: { coluna: string; ascendente: boolean }[] = [],
    maxLimit?: number,
  ) {
    const rows = (): Row[] => {
      const filtradas = (tables[table] ?? []).filter((l) => predicados.every((p) => p(l)));
      const ordenadas = [...filtradas].sort((a, b) => {
        for (const { coluna: column, ascendente } of orders) {
          const left = String(a[column] ?? "");
          const right = String(b[column] ?? "");
          if (left === right) continue;
          const cmp = left < right ? -1 : 1;
          return ascendente ? cmp : -cmp;
        }
        return 0;
      });
      return maxLimit === undefined ? ordenadas : ordenadas.slice(0, maxLimit);
    };
    const api: Record<string, unknown> = {
      select: () => query(table, predicados, orders, maxLimit),
      eq: (column: string, value: unknown) =>
        query(table, [...predicados, (l) => l[column] === value], orders, maxLimit),
      is: (column: string, value: unknown) =>
        query(table, [...predicados, (l) => l[column] === value], orders, maxLimit),
      or: (expression: string) =>
        query(table, [...predicados, (l) => matchesOrExpression(expression, l)], orders, maxLimit),
      limit: (n: number) => query(table, predicados, orders, n),
      order: (column: string, options?: { ascending?: boolean }) =>
        query(table, predicados, [...orders, { coluna: column, ascendente: options?.ascending !== false }], maxLimit),
      then: (resolver: (r: { data: Row[]; error: null }) => unknown) =>
        resolver({ data: rows(), error: null }),
    };
    return api;
  }
  return { from: (table: string) => query(table) };
}

function tenant(index: number, extra: Row = {}): Row {
  const n = String(index).padStart(6, "0");
  return {
    id: `00000000-0000-4000-8000-${n}`,
    slug: `tenant-${n}`,
    display_name: `Loja ${n}`,
    legal_name: `Comercio ${n} Ltda`,
    cnpj: `11.222.333/0001-${n.slice(-2)}`,
    status: "active",
    onboarded_at: "2026-01-05T00:00:00.000Z",
    suspended_at: null,
    created_at: new Date(Date.UTC(2026, 0, 1) + index * 1000).toISOString(),
    user_count: [{ count: 3 }],
    conversations_count: [{ count: 7 }],
    ...extra,
  };
}

/** A real RFC 4180 parser: quotes, commas, and line breaks inside cells. */
function parseCsv(csv: string): string[][] {
  const sourceText = csv.replace(/^\uFEFF/, "");
  const matriz: string[][] = [];
  let row: string[] = [];
  let celula = "";
  let insideQuotes = false;
  for (let i = 0; i < sourceText.length; i += 1) {
    const character = sourceText[i] as string;
    if (insideQuotes) {
      if (character === '"' && sourceText[i + 1] === '"') {
        celula += '"';
        i += 1;
      } else if (character === '"') {
        insideQuotes = false;
      } else {
        celula += character;
      }
      continue;
    }
    if (character === '"') {
      insideQuotes = true;
      continue;
    }
    if (character === ",") {
      row.push(celula);
      celula = "";
      continue;
    }
    if (character === "\n") {
      row.push(celula);
      matriz.push(row);
      row = [];
      celula = "";
      continue;
    }
    if (character === "\r") continue;
    celula += character;
  }
  if (celula !== "" || row.length > 0) {
    row.push(celula);
    matriz.push(row);
  }
  return matriz;
}

function setup(rows: Row[]): void {
  vi.mocked(createAdminClient).mockReturnValue(dubleAdmin({ organizations: rows }) as never);
}

function callExport(url = ""): Promise<Response> {
  return exportar(new NextRequest(`${URL_BASE}${url}`));
}

function callListing(url: string): Promise<Response> {
  return listar(new NextRequest(`http://localhost/api/v1/admin/tenants${url}`));
}

beforeEach(() => {
  vi.mocked(requirePlatformAdmin).mockReset();
  vi.mocked(requirePlatformAdmin).mockResolvedValue({ user: { id: USER } } as never);
  vi.mocked(audit).mockClear();
  vi.mocked(createAdminClient).mockReset();
  setup([tenant(1), tenant(2)]);
});

describe("the response envelope", () => {
  it("⭐ includes a UTF-8 BOM, the correct Content-Type, and a dated attachment", async () => {
    const res = await callExport();

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toBe(
      `attachment; filename="tenants-${new Date().toISOString().slice(0, 10)}.csv"`,
    );

    // The BOM is the first THREE bytes: `res.text()` strips it, so inspect
    // the binary, as the browser's download handler sees the file.
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it("⭐ returns the 11 AdminTenantRow columns in order, with no extras", async () => {
    const csv = await (await callExport()).text();

    expect(parseCsv(csv)[0]).toEqual(HEADER.split(","));
  });

  it("emits the count as a PLAIN NUMBER, not the read's {count} object", async () => {
    const csv = await (await callExport()).text();
    const dataRows = parseCsv(csv).slice(1);

    expect(dataRows[0]?.[9]).toBe("3");
    expect(dataRows[0]?.[10]).toBe("7");
    // Neither the read's `{count}` object nor its `count` key appears in the file.
    expect(dataRows.flat().join(",")).not.toContain("count");
    expect(dataRows.flat().join(",")).not.toContain("{");
  });

  it("a non-CSV format returns 422 with guidance", async () => {
    const res = await callExport("?formato=xlsx");

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.message).toContain("?formato=csv");
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("the same list as the read route", () => {
  it("⭐ without filters, returns the same tenants in the same order", async () => {
    const listingIds = ((await (await callListing("?limit=100")).json()) as {
      data: { id: string }[];
    }).data.map((t) => t.id);
    const csv = await (await callExport()).text();
    const fileIds = parseCsv(csv).slice(1).map((row) => row[0]);

    expect(listingIds).toHaveLength(2);
    expect(fileIds).toEqual(listingIds);
  });

  it("⭐ passes `?q=` and `?status=` through unchanged: same filters, same results", async () => {
    setup([
      tenant(1),
      tenant(2, { display_name: "Acme Distribuidora", slug: "acme-distribuidora" }),
      tenant(3, { status: "suspended" }),
      tenant(4, { status: "redacted" }),
      tenant(5, { status: "active", display_name: "Acme Varejo", onboarded_at: null }),
    ]);

    for (const url of ["?q=acme&status=active", "?status=suspended", "?status=onboarding", "?q=000003"]) {
      const fromListing = ((await (await callListing(`${url}&limit=100`)).json()) as {
        data: { id: string }[];
      }).data.map((t) => t.id);
      const csv = await (await callExport(url)).text();
      const fromFile = parseCsv(csv).slice(1).map((row) => row[0]);

      expect(fromFile, `filtro ${url}`).toEqual(fromListing);
    }
  });

  it("the `status=onboarding` filter uses the derived state, as in the listing", async () => {
    setup([tenant(1), tenant(2, { onboarded_at: null })]);

    const csv = await (await callExport("?status=onboarding")).text();

    expect(parseCsv(csv).slice(1).map((l) => l[0])).toEqual([tenant(2).id]);
  });
});

describe("⭐ redacted tenants do not expose data removed by anonymization", () => {
  const ORIGINAL = {
    display_name: "Loja do João",
    legal_name: "João Comércio e Participações Ltda",
    cnpj: "12.345.678/0001-90",
  };

  it("the row omits the original display_name, legal_name, and cnpj", async () => {
    setup([
      tenant(1, { status: "redacted", ...ORIGINAL }),
      tenant(2, { status: "active", ...ORIGINAL }),
    ]);

    const csv = await (await callExport()).text();
    const rows = parseCsv(csv).slice(1);
    const redacted = rows.find((l) => l[5] === "redacted") as string[];
    const active = rows.find((l) => l[5] === "active") as string[];

    // Control: the file DOES include company names — the active row contains
    // all three values. Without this, the case could pass simply because the CSV lacked them.
    expect(active.slice(2, 5)).toEqual([ORIGINAL.display_name, ORIGINAL.legal_name, ORIGINAL.cnpj]);
    for (const value of Object.values(ORIGINAL)) {
      expect(redacted.join(","), `${value} vazou na linha redigida`).not.toContain(value);
    }
    // The inventory remains readable: ID and slug are technical identifiers.
    expect(redacted[0]).toBe(tenant(1).id);
    expect(redacted[1]).toBe(tenant(1).slug);
    expect(redacted[5]).toBe("redacted");
  });

  it("replaces removed data with the redaction marker from lib/lgpd/cascata.ts", async () => {
    const { NOTA_REDIGIDA: REDACTED_NOTE } = await import("@/lib/lgpd/cascata");
    setup([tenant(1, { status: "redacted", ...ORIGINAL })]);

    const csv = await (await callExport()).text();
    const row = parseCsv(csv)[1] as string[];

    expect(row[2]).toBe(REDACTED_NOTE);
    expect(row[3]).toBe(REDACTED_NOTE);
    // CNPJ has no redacted form: a value that no longer exists is emitted empty.
    expect(row[4]).toBe("");
  });

  it("preserves data ALREADY redacted by anonymization — the rule is idempotent", async () => {
    const { SUFIXO_ANONIMIZADO: ANONYMIZED_SUFFIX } = await import("@/lib/lgpd/cascata");
    const alreadyRedacted = `Comercio 000001${ANONYMIZED_SUFFIX}`;
    setup([tenant(1, { status: "redacted", legal_name: alreadyRedacted })]);

    const csv = await (await callExport()).text();

    expect(csv).toContain(alreadyRedacted);
  });
});

describe("cells a spreadsheet might interpret as formulas", () => {
  it("⭐ prefixes tenant text starting with = or @ with an apostrophe; leaves the rest unchanged", async () => {
    setup([
      tenant(1, { status: "active", display_name: "=1+1", legal_name: "@x" }),
      tenant(2, { status: "active", display_name: "Loja Comum", legal_name: "Loja Comum Ltda" }),
    ]);

    const csv = await (await callExport()).text();
    const rows = parseCsv(csv).slice(1);
    const perigosa = rows.find((l) => l[0] === tenant(1).id) as string[];
    const control = rows.find((l) => l[0] === tenant(2).id) as string[];

    expect(perigosa.slice(2, 4)).toEqual(["'=1+1", "'@x"]);
    // Control: ordinary text gets no prefix, and the count remains numeric.
    expect(control.slice(2, 4)).toEqual(["Loja Comum", "Loja Comum Ltda"]);
    expect(control[9]).toBe("3");
  });

  it("a formula-like value after `;` is also emitted as text (pt-BR Excel splits on `;`)", async () => {
    setup([tenant(1, { status: "active", display_name: "Loja;=1+1", legal_name: "A;@x;B" })]);

    const csv = await (await callExport()).text();
    const row = parseCsv(csv).slice(1)[0] as string[];

    expect(row.slice(2, 4)).toEqual(["Loja;'=1+1", "A;'@x;B"]);
  });

  it("a formula-like value after a line break or comma is also text (for readers that ignore quotes)", async () => {
    setup([tenant(1, { status: "active", display_name: "Loja\n=1+1", legal_name: "A,@x" })]);

    const csv = await (await callExport()).text();
    const row = parseCsv(csv).slice(1)[0] as string[];

    expect(row.slice(2, 4)).toEqual(["Loja\n'=1+1", "A,'@x"]);
  });
});

describe("the export limit", () => {
  it("⭐ truncates above the limit at 10,000 and sets X-Export-Truncado", async () => {
    setup(Array.from({ length: EXPORT_LIMIT + 1 }, (_, k) => tenant(k + 1)));

    const res = await callExport();
    const rows = parseCsv(await res.text());

    expect(rows).toHaveLength(EXPORT_LIMIT + 1); // header + 10,000
    expect(res.headers.get("X-Export-Truncado")).toBe("true");
  });

  it("below the limit, no truncation header is set", async () => {
    const res = await callExport();

    expect(res.headers.get("X-Export-Truncado")).toBeNull();
  });
});

describe("the audit trail", () => {
  it("⭐ records platform.tenants_exported with the total, truncation state, and filters", async () => {
    await callExport("?status=active");

    expect(audit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(audit).mock.calls[0]![0]).toMatchObject({
      action: "platform.tenants_exported",
      actorUserId: USER,
      actingAsPlatformAdmin: true,
      bypassedRls: true,
      metadata: { total: 2, truncado: false, filtros: { status: "active", has_q: false } },
    });
  });

  it("never records the search TEXT — only whether a search was performed", async () => {
    await callExport("?q=acme");

    expect(JSON.stringify(vi.mocked(audit).mock.calls[0]![0].metadata)).not.toContain("acme");
  });
});

describe("authorization", () => {
  it("without requirePlatformAdmin, returns 403 without touching the database", async () => {
    vi.mocked(requirePlatformAdmin).mockRejectedValue(new Error("não é admin"));

    const res = await callExport();

    expect(res.status).toBe(403);
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("an invalid query returns 400 using the same validation as the listing", async () => {
    const res = await callExport("?limit=999");

    expect(res.status).toBe(400);
    expect(createAdminClient).not.toHaveBeenCalled();
  });
});
