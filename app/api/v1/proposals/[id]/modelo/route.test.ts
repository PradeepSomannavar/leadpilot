// app/api/v1/proposals/[id]/modelo/route.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mocks: Record<string, any> = vi.hoisted(() => ({
  requireRole: vi.fn(),
  requireSupportWrite: vi.fn(),
  createAdminClient: vi.fn(),
  audit: vi.fn(),
  traduzir: vi.fn((txt: string) => txt),
  resolverModelo: vi.fn(),
  resolverAvisoDeRevisaoSeProntaOuEncerrada: vi.fn(),
}));

vi.mock("@/lib/propostas/porta", () => ({ sePropostasDesligadas: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: mocks.requireSupportWrite }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/i18n/dicionario", () => ({ translate: mocks.traduzir }));
vi.mock("@/lib/propostas/modelos/resolver", () => ({ resolverModelo: mocks.resolverModelo }));
vi.mock("@/lib/propostas/aviso-de-revisao", () => ({ resolverAvisoDeRevisaoSeProntaOuEncerrada: mocks.resolverAvisoDeRevisaoSeProntaOuEncerrada }));

import { PATCH } from "./route";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const PROPOSAL_ID = "11111111-1111-4111-8111-111111111111";
const ROLE_RANK: Record<string, number> = { viewer: 1, agent: 2, manager: 3, admin: 4 };

interface WorldOptions {
  papel?: keyof typeof ROLE_RANK;
  status?: string;
  templateSlug?: string | null;
  sugestao?: string | null;
  modeloResolve?: { slug: string; version: number } | null;
  secoesEditadas?: Record<string, string> | null;
}

function buildWorld(opts: WorldOptions = {}) {
  const role = opts.papel ?? "manager";
  const rank = ROLE_RANK[role] ?? 0;
  mocks.requireRole.mockImplementation(async (minRole: keyof typeof ROLE_RANK) => {
    const minRank = ROLE_RANK[minRole] ?? 0;
    return rank < minRank
      ? { ok: false, response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), { status: 403 }) }
      : { ok: true, user: { id: "u1", idioma: "pt-BR" }, org: { orgId: ORG_ID } };
  });
  mocks.requireSupportWrite.mockResolvedValue(null);

  const proposalRow = {
    id: PROPOSAL_ID,
    status: opts.status ?? "rascunho",
    template_slug: opts.templateSlug ?? null,
    template_slug_sugerido: opts.sugestao ?? null,
    secoes_editadas: opts.secoesEditadas ?? null,
  };

  let updateCapturado: Record<string, unknown> | undefined;
  const admin = {
    from: vi.fn((table: string) => {
      if (table === "crm_proposals") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: proposalRow }),
              }),
            }),
          }),
          update: (payload: Record<string, unknown>) => {
            updateCapturado = payload;
            return { eq: () => ({ eq: () => Promise.resolve({ error: null }) }) };
          },
        };
      }
      throw new Error(`tabela inesperada no mock: ${table}`);
    }),
  };
  mocks.createAdminClient.mockReturnValue(admin);

  mocks.resolverModelo.mockImplementation(async () => {
    const m = opts.modeloResolve === undefined ? { slug: "landing_page", version: 1 } : opts.modeloResolve;
    if (!m) return null;
    return { ...m, sections: [], sectionOrder: [], origem: "base" };
  });

  return { updateCapturado: () => updateCapturado };
}

function reqWithBody(body: unknown) {
  return new Request("http://x", { method: "PATCH", body: JSON.stringify(body) }) as never;
}

function ctx(id = PROPOSAL_ID) {
  return { params: Promise.resolve({ id }) };
}

describe("PATCH /api/v1/proposals/[id]/modelo", () => {
  beforeEach(() => vi.clearAllMocks());

  it("confirms a valid template: saves template_slug/version and clears the suggestion", async () => {
    const world = buildWorld({ sugestao: "landing_page", modeloResolve: { slug: "landing_page", version: 1 } });
    const res = await PATCH(reqWithBody({ template_slug: "landing_page" }), ctx());
    expect(res.status).toBe(200);
    expect(world.updateCapturado()).toMatchObject({
      template_slug: "landing_page",
      template_version: expect.any(Number),
      template_slug_sugerido: null,
    });
  });

  it("rejects a template absent from both the catalog and the organization", async () => {
    buildWorld({ modeloResolve: null });
    const res = await PATCH(reqWithBody({ template_slug: "nao_existe" }), ctx());
    expect(res.status).toBe(422);
  });

  it("rejects confirming a template on a proposal that is no longer a draft", async () => {
    buildWorld({ status: "enviada" });
    const res = await PATCH(reqWithBody({ template_slug: "landing_page" }), ctx());
    expect(res.status).toBe(409);
  });

  it("template_slug: null removes the confirmed template without changing the suggestion", async () => {
    const world = buildWorld({ templateSlug: "landing_page", sugestao: "ecommerce" });
    const res = await PATCH(reqWithBody({ template_slug: null }), ctx());
    expect(res.status).toBe(200);
    expect(world.updateCapturado()).toMatchObject({ template_slug: null, template_version: null });
    expect(world.updateCapturado()).not.toHaveProperty("template_slug_sugerido");
  });

  it("confirming a template when pricing is already valid resolves the review notice", async () => {
    buildWorld({ sugestao: "landing_page", modeloResolve: { slug: "landing_page", version: 1 } });
    const res = await PATCH(reqWithBody({ template_slug: "landing_page" }), ctx());
    expect(res.status).toBe(200);
    expect(mocks.resolverAvisoDeRevisaoSeProntaOuEncerrada).toHaveBeenCalledWith(expect.anything(), ORG_ID, PROPOSAL_ID);
  });

  it("changing the template with an overridden section WITHOUT confirmation returns 409 and changes nothing", async () => {
    const world = buildWorld({ templateSlug: "landing_page", secoesEditadas: { summary: "x" }, modeloResolve: { slug: "ecommerce", version: 1 } });
    const res = await PATCH(reqWithBody({ template_slug: "ecommerce" }), ctx());
    expect(res.status).toBe(409);
    expect(world.updateCapturado()).toBeUndefined();
  });

  it("changing the template with an overridden section AND confirmation saves it and discards the overrides", async () => {
    const world = buildWorld({ templateSlug: "landing_page", secoesEditadas: { summary: "x" }, modeloResolve: { slug: "ecommerce", version: 1 } });
    const res = await PATCH(reqWithBody({ template_slug: "ecommerce", descartar_reescritas: true }), ctx());
    expect(res.status).toBe(200);
    expect(world.updateCapturado()).toMatchObject({ template_slug: "ecommerce", secoes_editadas: null });
  });

  it("reconfirming the SAME template does not ask for confirmation or delete overrides", async () => {
    const world = buildWorld({ templateSlug: "landing_page", secoesEditadas: { summary: "x" }, modeloResolve: { slug: "landing_page", version: 1 } });
    const res = await PATCH(reqWithBody({ template_slug: "landing_page" }), ctx());
    expect(res.status).toBe(200);
    expect(world.updateCapturado()).not.toHaveProperty("secoes_editadas");
  });
});
