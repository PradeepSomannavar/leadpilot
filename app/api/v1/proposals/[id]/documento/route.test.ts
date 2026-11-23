// app/api/v1/proposals/[id]/documento/route.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mocks: Record<string, any> = vi.hoisted(() => ({
  requireRole: vi.fn(),
  requireSupportWrite: vi.fn(),
  createAdminClient: vi.fn(),
  audit: vi.fn(),
  traduzir: vi.fn((txt: string) => txt),
  resolverModelo: vi.fn(),
  resolverAviso: vi.fn(),
}));

vi.mock("@/lib/propostas/porta", () => ({ sePropostasDesligadas: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: mocks.requireSupportWrite }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/i18n/dicionario", () => ({ traduzir: mocks.traduzir }));
vi.mock("@/lib/propostas/modelos/resolver", () => ({ resolverModelo: mocks.resolverModelo }));
vi.mock("@/lib/propostas/aviso-de-revisao", () => ({ resolverAvisoDeRevisaoSeProntaOuEncerrada: mocks.resolverAviso }));

import { GET, PATCH } from "./route";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const PROPOSTA_ID = "11111111-1111-4111-8111-111111111111";
const ROLE_RANK: Record<string, number> = { viewer: 1, agent: 2, manager: 3, admin: 4 };

interface MundoOpts {
  papel?: keyof typeof ROLE_RANK;
  status?: string;
  templateSlug?: string | null;
  sugestao?: string | null;
  secoesEditadas?: Record<string, string> | null;
  briefingJson?: Record<string, unknown> | null;
  contato?: { name: string | null; display_name: string | null } | null;
}

function montarMundo(opts: MundoOpts = {}) {
  const papel = opts.papel ?? "manager";
  const rank = ROLE_RANK[papel] ?? 0;
  mocks.requireRole.mockImplementation(async (minRole: keyof typeof ROLE_RANK) => {
    const minRank = ROLE_RANK[minRole] ?? 0;
    return rank < minRank
      ? { ok: false, response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), { status: 403 }) }
      : { ok: true, user: { id: "u1", idioma: "pt-BR" }, org: { orgId: ORG_ID } };
  });
  mocks.requireSupportWrite.mockResolvedValue(null);

  const propostaRow = {
    id: PROPOSTA_ID,
    organization_id: ORG_ID,
    status: opts.status ?? "rascunho",
    template_slug: opts.templateSlug ?? null,
    template_slug_sugerido: opts.sugestao ?? null,
    briefing_json: opts.briefingJson ?? null,
    secoes_editadas: opts.secoesEditadas ?? null,
    pricing_status: "manual",
    contact_id: "contato-1",
    titulo: "Site catálogo",
    prazo_dias_uteis: 20,
    pagamento: "50_50",
    valid_until: "2026-12-31",
    total_cents: 250000,
    moeda: "BRL",
    created_at: "2026-09-26T00:00:00.000Z",
  };

  let secoesEditadasCapturadas: Record<string, unknown> | undefined;
  let briefingCapturado: Record<string, unknown> | undefined;
  const admin = {
    from: vi.fn((tabela: string) => {
      if (tabela === "crm_proposals") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: propostaRow }),
              }),
            }),
          }),
          update: (payload: Record<string, unknown>) => {
            if ("secoes_editadas" in payload) {
              secoesEditadasCapturadas = payload.secoes_editadas as Record<string, unknown>;
            }
            if ("briefing_json" in payload) briefingCapturado = payload.briefing_json as Record<string, unknown>;
            return { eq: () => ({ eq: () => Promise.resolve({ error: null }) }) };
          },
        };
      }
      if (tabela === "crm_proposal_items") {
        return { select: () => ({ eq: () => ({ eq: () => Promise.resolve({ data: [{ preco_unitario_cents: 1000 }] }) }) }) };
      }
      if (tabela === "contacts") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: opts.contato ?? null }),
              }),
            }),
          }),
        };
      }
      throw new Error(`tabela inesperada no mock: ${tabela}`);
    }),
  };
  mocks.createAdminClient.mockReturnValue(admin);

  mocks.resolverModelo.mockImplementation(async (_db: unknown, _org: string, slug: string) => {
    if (opts.templateSlug === null || opts.templateSlug === undefined) return null;
    return {
      slug,
      version: 1,
      sectionOrder: ["resumo"],
      sections: [{ id: "resumo", title: "Summary", titleEs: null, body: "Projeto: {{project.name}}", bodyEs: null, required: true, conditional: false }],
      origem: "base",
    };
  });

  return {
    capturedSecoesEditadas: () => secoesEditadasCapturadas,
    capturedBriefing: () => briefingCapturado,
  };
}

describe("GET /api/v1/proposals/[id]/documento", () => {
  beforeEach(() => vi.clearAllMocks());

  it("a proposal without template_slug returns empty sections without throwing (Review Focus)", async () => {
    montarMundo({ templateSlug: null });
    const res = await GET(new Request("http://x") as never, { params: Promise.resolve({ id: PROPOSTA_ID }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.secoes).toEqual([]);
  });

  it("with a resolved template, renders the section using briefing data", async () => {
    montarMundo({ templateSlug: "site_institucional", briefingJson: { project: { name: "Site Catálogo" } } });
    const res = await GET(new Request("http://x") as never, { params: Promise.resolve({ id: PROPOSTA_ID }) });
    const body = await res.json();
    expect(body.data.secoes[0]).toMatchObject({ id: "resumo", body: "Projeto: Site Catálogo" });
  });

  it("an overridden section is REMOVED from the pending list (Review Focus)", async () => {
    montarMundo({
      templateSlug: "site_institucional",
      briefingJson: {},
      secoesEditadas: { resumo: "Texto final escrito à mão." },
    });
    const res = await GET(new Request("http://x") as never, { params: Promise.resolve({ id: PROPOSTA_ID }) });
    const body = await res.json();
    expect(body.data.secoes[0].body).toBe("Texto final escrito à mão.");
    expect(body.data.variaveisFaltando).toEqual([]);
  });

  it("returns modeloSlugSugerido when the proposal has a pending suggestion", async () => {
    montarMundo({ templateSlug: null, sugestao: "ecommerce" });
    const res = await GET(new Request("http://x") as never, { params: Promise.resolve({ id: PROPOSTA_ID }) });
    const body = await res.json();
    expect(body.data.modeloSlugSugerido).toBe("ecommerce");
  });
});

describe("PATCH /api/v1/proposals/[id]/documento", () => {
  beforeEach(() => vi.clearAllMocks());

  it("manager saves a section override", async () => {
    const { capturedSecoesEditadas } = montarMundo({ papel: "manager" });
    const req = new Request("http://x", { method: "PATCH", body: JSON.stringify({ secaoId: "resumo", texto: "Novo texto" }) });
    const res = await PATCH(req as never, { params: Promise.resolve({ id: PROPOSTA_ID }) });
    expect(res.status).toBe(200);
    expect(capturedSecoesEditadas()).toMatchObject({ resumo: "Novo texto" });
  });

  it("agent is denied (403) — only manager+ can edit a section (Global Constraint)", async () => {
    montarMundo({ papel: "agent" });
    const req = new Request("http://x", { method: "PATCH", body: JSON.stringify({ secaoId: "resumo", texto: "x" }) });
    const res = await PATCH(req as never, { params: Promise.resolve({ id: PROPOSTA_ID }) });
    expect(res.status).toBe(403);
  });

  it("an empty secaoId is rejected with 422 (Review Focus)", async () => {
    montarMundo({ papel: "manager" });
    const req = new Request("http://x", { method: "PATCH", body: JSON.stringify({ secaoId: "", texto: "x" }) });
    const res = await PATCH(req as never, { params: Promise.resolve({ id: PROPOSTA_ID }) });
    expect(res.status).toBe(422);
  });

  it("missing text is rejected with 422", async () => {
    montarMundo({ papel: "manager" });
    const req = new Request("http://x", { method: "PATCH", body: JSON.stringify({ secaoId: "resumo" }) });
    const res = await PATCH(req as never, { params: Promise.resolve({ id: PROPOSTA_ID }) });
    expect(res.status).toBe(422);
  });
});

describe("PATCH /documento — P1 (26/09 spec)", () => {
  beforeEach(() => vi.clearAllMocks());

  function patch(body: unknown) {
    return PATCH(new Request("http://x", { method: "PATCH", body: JSON.stringify(body) }) as never, {
      params: Promise.resolve({ id: PROPOSTA_ID }),
    });
  }

  it("for a sent proposal, saving a section returns 409 and does not write", async () => {
    const mundo = montarMundo({ status: "enviada", templateSlug: "site_institucional" });
    const res = await patch({ secaoId: "resumo", texto: "x" });
    expect(res.status).toBe(409);
    expect(mundo.capturedSecoesEditadas()).toBeUndefined();
  });

  it("for a sent proposal, filling a field returns 409 and does not write", async () => {
    const mundo = montarMundo({ status: "enviada", templateSlug: "site_institucional" });
    const res = await patch({ campo: "project.name", valor: "Website" });
    expect(res.status).toBe(409);
    expect(mundo.capturedBriefing()).toBeUndefined();
  });

  it("null text removes the override (reverts to template text) and preserves the others", async () => {
    const mundo = montarMundo({ templateSlug: "site_institucional", secoesEditadas: { resumo: "A", outra: "B" } });
    const res = await patch({ secaoId: "resumo", texto: null });
    expect(res.status).toBe(200);
    expect(mundo.capturedSecoesEditadas()).toEqual({ outra: "B" });
  });

  it("reverting the final override saves null, not an empty object", async () => {
    const mundo = montarMundo({ templateSlug: "site_institucional", secoesEditadas: { resumo: "A" } });
    await patch({ secaoId: "resumo", texto: null });
    expect(mundo.capturedSecoesEditadas()).toBeNull();
  });

  it("whitespace-only text is rejected (422) — use revert to template to clear it", async () => {
    montarMundo({ templateSlug: "site_institucional" });
    expect((await patch({ secaoId: "resumo", texto: "   " })).status).toBe(422);
  });

  it("filling a field saves it to the briefing and preserves existing data", async () => {
    const mundo = montarMundo({ templateSlug: "site_institucional", briefingJson: { client: { company: "X" } } });
    const res = await patch({ campo: "project.name", valor: "  Site da imobiliária  " });
    expect(res.status).toBe(200);
    expect(mundo.capturedBriefing()).toEqual({ client: { company: "X" }, project: { name: "Site da imobiliária" } });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "proposal.documento_campo_preenchido", metadata: { campo: "project.name" } }),
    );
  });

  it("a field unused by the template is rejected (422)", async () => {
    const mundo = montarMundo({ templateSlug: "site_institucional" });
    expect((await patch({ campo: "scope.pages_list", valor: "x" })).status).toBe(422);
    expect(mundo.capturedBriefing()).toBeUndefined();
  });

  it("a system-calculated field is rejected (422) even if the template uses it", async () => {
    mocks.resolverModelo.mockImplementationOnce(async () => ({
      slug: "x", version: 1, sectionOrder: ["a"], origem: "base",
      sections: [{ id: "a", title: "A", titleEs: null, body: "{{investment.total_formatted}}", bodyEs: null, required: true, conditional: false }],
    }));
    montarMundo({ templateSlug: "site_institucional" });
    expect((await patch({ campo: "investment.total_formatted", valor: "R$ 1" })).status).toBe(422);
  });

  it("a dangerous path segment is rejected (422)", async () => {
    montarMundo({ templateSlug: "site_institucional" });
    expect((await patch({ campo: "__proto__.x", valor: "y" })).status).toBe(422);
  });

  it("filling a field without a confirmed template is rejected (422)", async () => {
    montarMundo({ templateSlug: null });
    expect((await patch({ campo: "project.name", valor: "Website" })).status).toBe(422);
  });

  it("attempts to resolve the review notice after saving", async () => {
    montarMundo({ templateSlug: "site_institucional" });
    await patch({ campo: "project.name", valor: "Website" });
    expect(mocks.resolverAviso).toHaveBeenCalledWith(expect.anything(), ORG_ID, PROPOSTA_ID);
  });
});

describe("GET /documento — P1", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns status, camposFaltando with readable names, and temSecaoEditada", async () => {
    montarMundo({ templateSlug: "site_institucional", briefingJson: {}, secoesEditadas: { outra: "x" } });
    const res = await GET(new Request("http://x") as never, { params: Promise.resolve({ id: PROPOSTA_ID }) });
    const body = await res.json();
    expect(body.data.status).toBe("rascunho");
    expect(body.data.temSecaoEditada).toBe(true);
    expect(body.data.camposFaltando).toEqual([
      { caminho: "project.name", rotulo: "Project name", onde: "briefing", secoes: ["resumo"] },
    ]);
  });
});
