import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  role: vi.fn(),
  support: vi.fn(),
  audit: vi.fn(),
  admin: vi.fn(),
  modulo: vi.fn(),
  rate: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: deps.admin }));
vi.mock("@/lib/installation/modules", () => ({ isModuleEnabled: deps.modulo }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: deps.rate }));

import { GET, PUT } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const ID = "22222222-2222-4222-8222-222222222222";
const SOURCE = { schema: "public", tabela: "clientes", colunas: ["id", "nome"], descricao: "Quem compra" };
const STORED_SOURCE = { schema: "public", table: "clientes", columns: ["id", "nome"], description: "Quem compra" };

function database(response: { data: unknown; error?: unknown }) {
  const seen: { payload?: Record<string, unknown>; select?: string; eq: Array<[string, unknown]> } = { eq: [] };
  const chain: Record<string, unknown> = {};
  chain.update = (payload: Record<string, unknown>) => ((seen.payload = payload), chain);
  chain.select = (cols: string) => ((seen.select = cols), chain);
  chain.eq = (c: string, v: unknown) => (seen.eq.push([c, v]), chain);
  chain.maybeSingle = async () => ({ data: response.data, error: response.error ?? null });
  return { visto: seen, client: { from: () => chain } };
}

function put(body: unknown) {
  return new NextRequest(`http://localhost/api/v1/external-db/connections/${ID}/sources`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
const ctx = { params: Promise.resolve({ id: ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  deps.modulo.mockResolvedValue(true);
  deps.support.mockResolvedValue(null);
  deps.rate.mockResolvedValue({ allowed: true });
  deps.role.mockResolvedValue({
    ok: true,
    user: { id: "u-1", idioma: "pt-BR" },
    org: { orgId: ORG, role: "admin" },
  });
});

describe("PUT /connections/:id/sources", () => {
  it("saves mode and list together, filtering by the CONTEXT's organization, and audits counts only", async () => {
    const { visto: seen, client } = database({ data: { source_mode: "list", sources: [STORED_SOURCE] } });
    deps.admin.mockReturnValue(client);

    const res = await PUT(put({ source_mode: "list", sources: [SOURCE] }), ctx);

    expect(res.status).toBe(200);
    expect(seen.payload).toEqual({ source_mode: "list", sources: [STORED_SOURCE] });
    expect(seen.eq).toEqual([
      ["organization_id", ORG],
      ["id", ID],
    ]);
    expect(deps.audit).toHaveBeenCalledOnce();
    const event = deps.audit.mock.calls[0]![0] as { action: string; metadata: Record<string, unknown> };
    expect(event.action).toBe("external_db_sources.updated");
    expect(event.metadata).toEqual({ source_mode: "list", fontes: 1 });
    expect(JSON.stringify(event)).not.toContain("clientes");
  });

  it("connection from ANOTHER organization (the query doesn't find it): 404 and no success audit", async () => {
    const { client } = database({ data: null });
    deps.admin.mockReturnValue(client);
    const res = await PUT(put({ source_mode: "list", sources: [SOURCE] }), ctx);
    expect(res.status).toBe(404);
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("duplicate or malformed list: 422 and NOTHING is saved", async () => {
    const { visto: seen, client } = database({ data: { source_mode: "list", sources: [] } });
    deps.admin.mockReturnValue(client);
    const duplicada = await PUT(put({ source_mode: "list", sources: [SOURCE, SOURCE] }), ctx);
    const feia = await PUT(put({ source_mode: "list", sources: [{ tabela: "x" }] }), ctx);
    const wrongMode = await PUT(put({ source_mode: "talvez", sources: [] }), ctx);
    expect([duplicada.status, feia.status, wrongMode.status]).toEqual([422, 422, 422]);
    expect(seen.payload).toBeUndefined();
  });

  it("body outside the LIMITS: 422 and NOTHING is saved", async () => {
    const { visto: seen, client } = database({ data: { source_mode: "list", sources: [] } });
    deps.admin.mockReturnValue(client);
    const rest = Array.from({ length: 201 }, (_, i) => ({
      schema: "public",
      tabela: `tabela_${i}`,
      colunas: null,
      descricao: "",
    }));
    const tooManySources = await PUT(put({ source_mode: "list", sources: rest }), ctx);
    const descricaoLonga = await PUT(
      put({ source_mode: "list", sources: [{ ...SOURCE, descricao: "x".repeat(301) }] }),
      ctx,
    );
    const tooManyColumns = await PUT(
      put({
        source_mode: "list",
        sources: [{ ...SOURCE, colunas: Array.from({ length: 201 }, (_, i) => `coluna_${i}`) }],
      }),
      ctx,
    );
    const notAnArray = await PUT(put({ source_mode: "list", sources: "lixo" }), ctx);
    expect([tooManySources.status, descricaoLonga.status, tooManyColumns.status, notAnArray.status]).toEqual([
      422, 422, 422, 422,
    ]);
    expect(seen.payload).toBeUndefined();
  });

  it("body with an unknown key: 422 (strict contract)", async () => {
    const { client } = database({ data: null });
    deps.admin.mockReturnValue(client);
    const res = await PUT(put({ source_mode: "all", sources: [], organization_id: "outra" }), ctx);
    expect(res.status).toBe(422);
  });

  it("a non-admin doesn't get through (requireRole's response comes straight back)", async () => {
    deps.role.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    const res = await PUT(put({ source_mode: "list", sources: [] }), ctx);
    expect(res.status).toBe(403);
    // The mock returns 403 for any role: without this line, changing "admin" to
    // "viewer" in the route passed green (sabotaged in the #2634 triage).
    expect(deps.role).toHaveBeenCalledWith("admin", expect.anything());
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("read-only support session: the effect guard blocks before anything", async () => {
    deps.support.mockResolvedValue(new Response(null, { status: 403 }));
    const res = await PUT(put({ source_mode: "list", sources: [] }), ctx);
    expect(res.status).toBe(403);
    expect(deps.role).not.toHaveBeenCalled();
  });

  it("module off: 404", async () => {
    deps.modulo.mockResolvedValue(false);
    deps.admin.mockReturnValue({});
    const res = await PUT(put({ source_mode: "list", sources: [] }), ctx);
    expect(res.status).toBe(404);
  });
});

describe("GET /connections/:id/sources", () => {
  it("returns the mode and list of the context's organization", async () => {
    const { visto: seen, client } = database({ data: { source_mode: "list", sources: [STORED_SOURCE] } });
    deps.admin.mockReturnValue(client);
    const res = await GET(new NextRequest("http://localhost/x"), ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { source_mode: string; sources: unknown[] } };
    expect(body.data).toEqual({ source_mode: "list", sources: [SOURCE] });
    expect(seen.eq[0]).toEqual(["organization_id", ORG]);
    // The GET reads only the two safe columns — never the encrypted ones.
    expect(seen.select).toBe("source_mode, sources");
    const text = JSON.stringify(body);
    expect(text).not.toContain("password");
    expect(text).not.toContain("encrypted");
    expect(text).not.toContain("password_iv");
  });

  it("corrupted list in the database comes back EMPTY (fail closed), not the garbage", async () => {
    const { client } = database({ data: { source_mode: "list", sources: "lixo" } });
    deps.admin.mockReturnValue(client);
    const res = await GET(new NextRequest("http://localhost/x"), ctx);
    const body = (await res.json()) as { data: { sources: unknown[] } };
    expect(body.data.sources).toEqual([]);
  });

  it("connection that isn't the organization's: 404", async () => {
    const { client } = database({ data: null });
    deps.admin.mockReturnValue(client);
    const res = await GET(new NextRequest("http://localhost/x"), ctx);
    expect(res.status).toBe(404);
  });
});
