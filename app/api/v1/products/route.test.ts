import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";

/** What the route passed to `insert` — the subject of the assertions. */
let inserido: Record<string, unknown> | null = null;
/** The organization ID passed to `.eq()` on `organizations` — finding 4. */
let readOrganizationId: string | null = null;

function supabaseWith(moedaDaOrg: string | null, capabilityEnabled = false) {
  return {
    from: (table: string) => {
      if (table === "organizations") {
        return {
          select: () => ({
            eq: (_column: string, value: string) => {
              readOrganizationId = value;
              return {
                maybeSingle: async () => ({
                  data:
                    moedaDaOrg === null
                      ? null
                      : { currency: moedaDaOrg, settings: { catalogo: { capacidade: capabilityEnabled } } },
                  error: null,
                }),
              };
            },
          }),
        };
      }
      return {
        insert: (row: Record<string, unknown>) => {
          inserido = row;
          return {
            select: () => ({
              single: async () => ({ data: { id: "p1", ...row }, error: null }),
            }),
          };
        },
      };
    },
  };
}

function request(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/products", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

const PRODUCT = { codigo: "IP15", nome: "iPhone 15", preco_cents: 549900 };

beforeEach(() => {
  vi.clearAllMocks();
  inserido = null;
  readOrganizationId = null;
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER_ID },
    org: { orgId: ORG_ID },
  } as never);
});

describe("POST /api/v1/products — currency comes from the organization", () => {
  it("ignores currency supplied in the request body", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseWith("BRL") as never);
    const { POST } = await import("./route");

    const response = await POST(request({ ...PRODUCT, moeda: "USD" }));

    expect(response.status).toBe(201);
    expect(inserido).toMatchObject({ currency: "BRL" });
    expect(readOrganizationId).toBe(ORG_ID);
  });

  it("saves the currency declared by the organization, not the default", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseWith("MXN") as never);
    const { POST } = await import("./route");

    const response = await POST(request({ ...PRODUCT, moeda: "USD" }));

    expect(response.status).toBe(201);
    expect(inserido).toMatchObject({ currency: "MXN" });
    expect(readOrganizationId).toBe(ORG_ID);
  });

  it("explicitly uses the default currency when the organization lookup fails", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseWith(null) as never);
    const { POST } = await import("./route");

    const response = await POST(request({ ...PRODUCT, moeda: "USD" }));

    expect(response.status).toBe(201);
    expect(inserido).toMatchObject({ currency: "BRL" });
    expect(readOrganizationId).toBe(ORG_ID);
  });
});

// This test isolates the handler; support authorization is covered by its own suite.
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));

// ─── GET: server-side search and optional pagination ────────────────────────

/** Calls made by the route's query builder — the subject of the assertions. */
interface RecordedQuery {
  selectOpts: unknown;
  or: string[];
  range: [number, number] | null;
  limit: number | null;
}
let query: RecordedQuery;

function supabaseDeLeitura(rows: unknown[], total: number) {
  query = { selectOpts: undefined, or: [], range: null, limit: null };
  const result = { data: rows, error: null, count: total };
  const builder = {
    eq: () => builder,
    or: (f: string) => {
      query.or.push(f);
      return builder;
    },
    order: () => builder,
    range: async (de: number, to: number) => {
      query.range = [de, to];
      return result;
    },
    limit: async (n: number) => {
      query.limit = n;
      return result;
    },
  };
  return {
    from: () => ({
      select: (_columns: string, opts?: unknown) => {
        query.selectOpts = opts;
        return builder;
      },
    }),
  };
}

function listProducts(qs: string): NextRequest {
  return new NextRequest(`http://localhost/api/v1/products${qs}`, { method: "GET" });
}

describe("POST /api/v1/products — the capability follows the organization setting", () => {
  it("when disabled, returns 422 and does not write", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseWith("BRL") as never);
    const { POST } = await import("./route");

    const response = await POST(request({ ...PRODUCT, capacidade: "256GB" }));

    expect(response.status).toBe(422);
    expect(inserido).toBeNull();
  });

  it("when enabled, writes the product", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseWith("BRL", true) as never);
    const { POST } = await import("./route");

    const response = await POST(request({ ...PRODUCT, capacidade: "256GB" }));

    expect(response.status).toBe(201);
    expect(inserido).toMatchObject({ capacity: "256GB" });
  });
});

describe("GET /api/v1/products — the entire catalog, not only the first 500", () => {
  it("without `pagina`, returns the usual response: up to 500 rows and no `meta`", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseDeLeitura([{ id: "p1" }], 1) as never);
    const { GET } = await import("./route");

    const res = await GET(listProducts(""));
    const body = await res.json();

    expect(query.limit).toBe(500);
    expect(query.range).toBeNull();
    expect(body.meta).toBeUndefined();
  });

  it.each(["0", "abc", "-1"])("invalid `pagina=%s` counts as absent: legacy format without `meta`", async (p) => {
    vi.mocked(createClient).mockResolvedValue(supabaseDeLeitura([{ id: "p1" }], 1) as never);
    const { GET } = await import("./route");

    const body = await (await GET(listProducts(`?pagina=${p}`))).json();

    expect(query.limit).toBe(500);
    expect(query.range).toBeNull();
    expect(body.meta).toBeUndefined();
  });

  it("with `pagina=3`, requests the third slice of 50 from the database and returns the total", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseDeLeitura([{ id: "p1" }], 4412) as never);
    const { GET } = await import("./route");

    const res = await GET(listProducts("?pagina=3"));
    const body = await res.json();

    expect(query.range).toEqual([100, 149]);
    expect(query.selectOpts).toEqual({ count: "exact" });
    expect(body.meta).toMatchObject({ total: 4412, pagina: 3, por_pagina: 50, has_more: true });
  });

  it("a search containing a comma does not inject a condition into `.or()`", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseDeLeitura([], 0) as never);
    const { GET } = await import("./route");

    await GET(listProducts(`?busca=${encodeURIComponent("pistola,ativo.eq.false")}`));

    // Four columns, four conditions — none supplied by the search text.
    expect(query.or).toHaveLength(1);
    expect(query.or[0]?.split(",")).toHaveLength(4);
  });

  it.each(["c", ", ,", "()"])(
    "a term below the minimum (%j) returns an empty list without querying the database — like contact search",
    async (term) => {
      vi.mocked(createClient).mockResolvedValue(supabaseDeLeitura([{ id: "p1" }], 1) as never);
      const { GET } = await import("./route");

      const res = await GET(listProducts(`?busca=${encodeURIComponent(term)}`));
      const body = await res.json();

      expect(body.data).toEqual([]);
      expect(query.limit).toBeNull();
      expect(query.range).toBeNull();
    },
  );

  it("a below-minimum term with `pagina` returns an empty list WITH `meta`", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseDeLeitura([{ id: "p1" }], 1) as never);
    const { GET } = await import("./route");

    const res = await GET(listProducts("?busca=c&pagina=2"));
    const body = await res.json();

    expect(body.data).toEqual([]);
    expect(body.meta).toEqual({ total: 0, pagina: 2, por_pagina: 50, has_more: false });
  });
});

describe("GET /api/v1/products — page beyond the last page", () => {
  function supabaseBeyondLastPage(currentTotal: number) {
    const count = {
      eq: () => count,
      or: () => count,
      then: (resolve: (v: unknown) => void) => resolve({ count: currentTotal, error: null }),
    };
    const listing = {
      eq: () => listing,
      or: () => listing,
      order: () => listing,
      range: async () => ({
        data: null,
        count: null,
        error: { code: "PGRST103", message: "Requested range not satisfiable" },
      }),
    };
    return {
      from: () => ({
        select: (_c: string, opts?: { head?: boolean }) => (opts?.head ? count : listing),
      }),
    };
  }

  it("returns an empty list with the current total, not a 500 error", async () => {
    vi.mocked(createClient).mockResolvedValue(supabaseBeyondLastPage(529) as never);
    const { GET } = await import("./route");

    const res = await GET(listProducts("?pagina=99"));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data).toEqual([]);
    expect(body.meta).toMatchObject({ total: 529, pagina: 99, has_more: false });
  });
});
