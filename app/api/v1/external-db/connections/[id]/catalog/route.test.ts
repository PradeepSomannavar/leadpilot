import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  role: vi.fn(),
  audit: vi.fn(),
  admin: vi.fn(),
  modulo: vi.fn(),
  rate: vi.fn(),
  acesso: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: deps.admin }));
vi.mock("@/lib/installation/modules", () => ({ isModuleEnabled: deps.modulo }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: deps.rate }));
vi.mock("@/lib/external-db/access", () => ({ openAccess: deps.acesso }));

import { GET } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const ID = "22222222-2222-4222-8222-222222222222";
const TABLE = {
  schema: "public",
  nome: "clientes",
  tipo: "tabela",
  colunas: [{ nome: "id", tipo: "uuid", nulavel: false, posicao: 1 }],
  chavePrimaria: ["id"],
  estimativaLinhas: 10,
};

const ctx = { params: Promise.resolve({ id: ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  deps.modulo.mockResolvedValue(true);
  deps.rate.mockResolvedValue({ allowed: true });
  deps.admin.mockReturnValue({});
  deps.role.mockResolvedValue({
    ok: true,
    user: { id: "u-1", idioma: "pt-BR" },
    org: { orgId: ORG, role: "admin" },
  });
});

describe("GET /connections/:id/catalog", () => {
  it("admin, connection ok: returns the full catalog and audits counts", async () => {
    deps.acesso.mockResolvedValue({
      ok: true,
      conexao: { id: ID },
      dialeto: { catalogoCompleto: async () => [TABLE] },
    });

    const res = await GET(new NextRequest("http://localhost/x"), ctx);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { tabelas: unknown[] } };
    expect(body.data.tabelas).toHaveLength(1);
    expect(deps.audit).toHaveBeenCalledOnce();
    const event = deps.audit.mock.calls[0]![0] as { metadata: Record<string, unknown> };
    expect(event.metadata).toEqual({ escopo: "catalogo_completo", tabelas: 1 });
    expect(deps.rate).toHaveBeenCalledWith(`external-db:catalog:${ORG}`, 30, 60);
  });

  it("a non-admin doesn't get through (requireRole's response comes straight back)", async () => {
    deps.role.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    const res = await GET(new NextRequest("http://localhost/x"), ctx);
    expect(res.status).toBe(403);
    // The mock returns 403 for any role: without this line, changing "admin" to
    // "viewer" in the route passed green (sabotaged in the #2634 triage).
    expect(deps.role).toHaveBeenCalledWith("admin", expect.anything());
    expect(deps.acesso).not.toHaveBeenCalled();
  });

  it("connection from ANOTHER organization: 404, with the context's ORG as the second argument", async () => {
    deps.acesso.mockResolvedValue({ ok: false, motivo: "nao_encontrada" });
    const res = await GET(new NextRequest("http://localhost/x"), ctx);
    expect(res.status).toBe(404);
    // The organization never comes from the URL or the body: it's the authenticated context's.
    expect(deps.acesso).toHaveBeenCalledWith(expect.anything(), ORG, ID);
  });

  it("module off: 404 and the source database isn't even touched", async () => {
    deps.modulo.mockResolvedValue(false);
    const res = await GET(new NextRequest("http://localhost/x"), ctx);
    expect(res.status).toBe(404);
    expect(deps.acesso).not.toHaveBeenCalled();
  });

  it("limit exceeded: 429 and the source database isn't even touched", async () => {
    deps.rate.mockResolvedValue({ allowed: false });
    const res = await GET(new NextRequest("http://localhost/x"), ctx);
    expect(res.status).toBe(429);
    expect(deps.acesso).not.toHaveBeenCalled();
  });

  it("source database down: 502", async () => {
    deps.acesso.mockResolvedValue({
      ok: true,
      conexao: { id: ID },
      dialeto: {
        catalogoCompleto: async () => {
          throw new Error("conexão recusada");
        },
      },
    });
    const res = await GET(new NextRequest("http://localhost/x"), ctx);
    expect(res.status).toBe(502);
  });
});
