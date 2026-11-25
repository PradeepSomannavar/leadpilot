import { describe, expect, it, vi, beforeEach } from "vitest";

import type { ActiveOrg } from "@/lib/auth/types";

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  tabelaDoObjeto: vi.fn(),
  select: vi.fn(),
  /** Per-organization existence check: `true` means the company has no records. */
  semFichasNaOrg: vi.fn(() => false),
  /** When an error is returned, the COUNT failed (not the list). */
  erroNaContagem: vi.fn<() => { code: string; message: string } | null>(() => null),
  /** Organizations requested by the COUNT, tracked separately from the list. */
  orgsNaContagem: [] as unknown[],
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/modulos/dados/tabela", () => ({ tabelaDoObjeto: mocks.tabelaDoObjeto }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      return {
        select: (columns: string, options?: { head?: boolean }) => {
          if (options?.head) {
            const countCalls: Record<string, unknown> = {};
            countCalls.limit = vi.fn(() => countCalls);
            countCalls.eq = vi.fn((column: string, value: unknown) => {
              if (column === "organization_id") mocks.orgsNaContagem.push(value);
              return countCalls;
            });
            countCalls.then = (r: (v: unknown) => unknown) => {
              const countError = mocks.erroNaContagem();
              if (countError) return r({ count: null, error: countError });
              return r({ count: mocks.semFichasNaOrg() ? 0 : 1, error: null });
            };
            return countCalls;
          }
          const list = mocks.select() as { select: (c: string) => unknown };
          return list.select(columns);
        },
      };
    },
  }),
}));

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const CONTACT = "bbbbbbbb-0000-4000-8000-000000000002";

/** Minimal client chain: `.select().eq().eq().order().limit()`. */
function query(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "order", "limit"]) chain[m] = vi.fn(() => chain);
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows, error: null });
  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
  const org: ActiveOrg = { orgId: ORG, role: "viewer" } as ActiveOrg;
  mocks.requireRole.mockResolvedValue({ ok: true, org, user: { id: "u1" } });
  mocks.semFichasNaOrg.mockReturnValue(false);
  mocks.erroNaContagem.mockReturnValue(null);
  mocks.orgsNaContagem.length = 0;
  mocks.tabelaDoObjeto.mockResolvedValue({
    tabela: "m_clinica_odontograma_marcacao",
    campos: [{ slug: "dente", tipo: "inteiro" }],
    refDoContato: "paciente_id",
  });
});

async function callRoute(url: string, params: { modulo: string; objeto: string }) {
  const { GET } = await import("./route");
  return GET(new Request(url), { params: Promise.resolve(params) });
}

describe("GET /api/v1/modulos/[modulo]/[objeto]", () => {
  it("filters by the SESSION organization and ignores any organization in the URL", async () => {
    const chain = query([{ id: "f1", dente: 11 }]);
    mocks.select.mockReturnValue(chain);

    const otherOrg = "cccccccc-0000-4000-8000-000000000003";
    const r = await callRoute(
      `https://x/api/v1/modulos/odontograma/marcacao?contato=${CONTACT}&organization_id=${otherOrg}`,
      { modulo: "odontograma", objeto: "marcacao" },
    );

    expect(r.status).toBe(200);
    const filteredOrgs = (chain.eq as ReturnType<typeof vi.fn>).mock.calls
      .filter((c) => c[0] === "organization_id")
      .map((c) => c[1]);
    expect(filteredOrgs).toEqual([ORG]);
    expect(filteredOrgs).not.toContain(otherOrg);
  });

  it("returns 404 for an object that is not installed without querying", async () => {
    mocks.tabelaDoObjeto.mockResolvedValue(null);
    const r = await callRoute("https://x/api/v1/modulos/qualquer/coisa", {
      modulo: "qualquer",
      objeto: "coisa",
    });
    expect(r.status).toBe(404);
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it("⭐ a company WITHOUT records gets the SAME 404 as an uninstalled module", async () => {
    mocks.semFichasNaOrg.mockReturnValue(true);
    const r = await callRoute("https://x/api/v1/modulos/odontograma/marcacao", {
      modulo: "odontograma",
      objeto: "marcacao",
    });
    const requestBody = (await r.json()) as { error?: { code?: string; message?: string } };

    mocks.tabelaDoObjeto.mockResolvedValue(null);
    const notInstalled = await callRoute("https://x/api/v1/modulos/qualquer/coisa", {
      modulo: "qualquer",
      objeto: "coisa",
    });
    const notInstalledBody = (await notInstalled.json()) as {
      error?: { code?: string; message?: string };
    };

    expect(r.status).toBe(404);
    expect(notInstalled.status).toBe(404);
    // Same code AND message — matching status alone does not make the responses equivalent.
    expect(requestBody.error?.code).toBe(notInstalledBody.error?.code);
    expect(requestBody.error?.message).toBe(notInstalledBody.error?.message);
  });

  it("⭐ the COUNT uses the SESSION organization and excludes everyone else's records", async () => {
    mocks.select.mockReturnValue(query([{ id: "f1" }]));
    await callRoute("https://x/api/v1/modulos/odontograma/marcacao", {
      modulo: "odontograma",
      objeto: "marcacao",
    });
    // Without the filter, the count finds a row from ANOTHER company and the route returns 200
    // to a company with no records — isolation fails silently while all other tests pass.
    expect(mocks.orgsNaContagem).toEqual([ORG]);
  });

  it("⭐ a FAILED count returns 404, not 200 — when in doubt, the module does not exist here", async () => {
    mocks.erroNaContagem.mockReturnValue({ code: "42P01", message: "sem tabela" });
    const r = await callRoute("https://x/api/v1/modulos/odontograma/marcacao", {
      modulo: "odontograma",
      objeto: "marcacao",
    });
    // `if (error) return true` fails CLOSED. Returning `false` would allow reads precisely
    // when the server does not know how to answer.
    expect(r.status).toBe(404);
  });

  it("a company WITH records can still read — otherwise the preceding test would be vacuous", async () => {
    mocks.semFichasNaOrg.mockReturnValue(false);
    mocks.select.mockReturnValue(query([{ id: "f1", dente: 11 }]));
    const r = await callRoute("https://x/api/v1/modulos/odontograma/marcacao", {
      modulo: "odontograma",
      objeto: "marcacao",
    });
    expect(r.status).toBe(200);
  });

  it("returns the role guard's denial without querying", async () => {
    mocks.requireRole.mockResolvedValue({
      ok: false,
      response: new Response(null, { status: 403 }),
    });
    const r = await callRoute("https://x/api/v1/modulos/odontograma/marcacao", {
      modulo: "odontograma",
      objeto: "marcacao",
    });
    expect(r.status).toBe(403);
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it("requires a UUID for the requested contact and rejects free text before querying", async () => {
    mocks.select.mockReturnValue(query([]));
    const r = await callRoute("https://x/api/v1/modulos/odontograma/marcacao?contato=; drop table", {
      modulo: "odontograma",
      objeto: "marcacao",
    });
    expect(r.status).toBe(400);
  });
});
