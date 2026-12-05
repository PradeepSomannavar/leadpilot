// app/api/v1/proposals/[id]/previa/route.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mocks: Record<string, any> = vi.hoisted(() => ({
  requireRole: vi.fn(),
  createAdminClient: vi.fn(),
  renderDocumentoPdf: vi.fn(),
  marcaDaOrganizacaoParaPdf: vi.fn(),
  resolverModelo: vi.fn(),
  audit: vi.fn(),
  traduzir: vi.fn((txt: string) => txt),
}));

vi.mock("@/lib/propostas/porta", () => ({ sePropostasDesligadas: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/propostas/documento/pdf-do-documento", () => ({ renderDocumentoPdf: mocks.renderDocumentoPdf }));
vi.mock("@/lib/propostas/marca-da-organizacao-para-pdf", () => ({ marcaDaOrganizacaoParaPdf: mocks.marcaDaOrganizacaoParaPdf }));
vi.mock("@/lib/propostas/modelos/resolver", () => ({ resolverModelo: mocks.resolverModelo }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/i18n/dicionario", () => ({ translate: mocks.traduzir }));

import { GET } from "./route";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG_ID = "33333333-3333-4333-8333-333333333333";
const PROPOSAL_ID = "11111111-1111-4111-8111-111111111111";
const ROLE_RANK: Record<string, number> = { viewer: 1, agent: 2, manager: 3, admin: 4 };

interface PreviewWorldOptions {
  papel?: keyof typeof ROLE_RANK;
  /** The proposal exists ONLY in this organization — `null` represents one from another. */
  organizacaoDaLinha?: string;
  templateSlug?: string | null;
  numero?: number | null;
  ano?: number | null;
  /** Briefing used for `{{project.name}}`: `{}` leaves the field missing. */
  briefingJson?: unknown;
}

function buildPreviewWorld(opts: PreviewWorldOptions = {}) {
  const role = opts.papel ?? "agent";
  const rank = ROLE_RANK[role] ?? 0;
  mocks.requireRole.mockImplementation(async (minRole: keyof typeof ROLE_RANK) => {
    const minRank = ROLE_RANK[minRole] ?? 0;
    return rank < minRank
      ? { ok: false, response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), { status: 403 }) }
      : { ok: true, user: { id: "u1", idioma: "pt-BR" }, org: { orgId: ORG_ID } };
  });

  const proposal = {
    id: PROPOSAL_ID,
    organization_id: opts.organizacaoDaLinha ?? ORG_ID,
    status: "rascunho",
    template_slug: opts.templateSlug === undefined ? "site_institucional" : opts.templateSlug,
    template_slug_sugerido: null,
    briefing_json: opts.briefingJson ?? { project: { name: "Site da imobiliária" } },
    secoes_editadas: null,
    pricing_status: "manual",
    contact_id: "contato-1",
    titulo: "Site da imobiliária",
    versao: 1,
    prazo_dias_uteis: 30,
    valid_until: "2026-12-31",
    total_cents: 350000,
    moeda: "BRL",
    condicoes: "50% no aceite",
    numero: opts.numero ?? null,
    ano: opts.ano ?? null,
    created_at: "2026-09-26T00:00:00.000Z",
  };

  /** Every write to `crm_proposals` — the preview must perform NONE. */
  const proposalWrites: unknown[] = [];
  const admin = {
    from: vi.fn((table: string) => {
      if (table === "crm_proposals") {
        return {
          select: () => {
            const filters = new Map<string, unknown>();
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const chain: any = {
              eq(field: string, value: unknown) {
                filters.set(field, value);
                return chain;
              },
              maybeSingle: async () => {
                const bateOrg = (filters.get("organization_id") ?? proposal.organization_id) === proposal.organization_id;
                const bateId = (filters.get("id") ?? proposal.id) === proposal.id;
                return { data: bateOrg && bateId ? proposal : null, error: null };
              },
            };
            return chain;
          },
          update: (payload: unknown) => {
            proposalWrites.push(payload);
            return { eq: () => ({ eq: () => Promise.resolve({ error: null }) }) };
          },
          insert: (payload: unknown) => {
            proposalWrites.push(payload);
            return Promise.resolve({ error: null });
          },
        };
      }
      if (table === "crm_proposal_items") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: async () => ({
                  data: [
                    {
                      id: "item-1",
                      proposal_id: PROPOSAL_ID,
                      product_id: null,
                      descricao: "Site institucional",
                      quantidade: 1,
                      preco_unitario_cents: 350000,
                      desconto_cents: 0,
                      position: 1000,
                    },
                  ],
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === "contacts") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { name: "Maria", display_name: "Maria", email: null, phone_number: null }, error: null }),
              }),
            }),
          }),
        };
      }
      if (table === "catalog_products") {
        return { select: () => ({ eq: () => ({ in: async () => ({ data: [], error: null }) }) }) };
      }
      throw new Error(`tabela inesperada no mock: ${table}`);
    }),
  };
  mocks.createAdminClient.mockReturnValue(admin);

  mocks.resolverModelo.mockImplementation(async (_db: unknown, _org: string, slug: string) => {
    if (!proposal.template_slug) return null;
    return {
      slug,
      version: 1,
      sectionOrder: ["resumo"],
      sections: [{ id: "resumo", title: "Summary", titleEs: null, body: "Projeto: {{project.name}}", bodyEs: null, required: true, conditional: false }],
      origem: "base",
    };
  });
  mocks.marcaDaOrganizacaoParaPdf.mockResolvedValue({ appName: "Clínica X", accentHex: "#111111", logoUrl: null });
  mocks.renderDocumentoPdf.mockImplementation(async () => Buffer.from("%PDF-1.4 prévia"));

  return {
    escritasEmPropostas: proposalWrites,
    async GET() {
      return GET(new Request(`http://localhost/api/v1/proposals/${PROPOSAL_ID}/previa`) as never, {
        params: Promise.resolve({ id: PROPOSAL_ID }),
      });
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.traduzir.mockImplementation((txt: string) => txt);
});

describe("GET /api/v1/proposals/[id]/previa", () => {
  it("returns 200 with the PDF and performs NO writes to crm_proposals (read-only: no number allocation or status changes)", async () => {
    const world = buildPreviewWorld();
    const res = await world.GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Content-Disposition")).toBe("inline; filename=previa-proposta.pdf");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(world.escritasEmPropostas).toEqual([]);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("draft: the PDF is marked as a preview with no number", async () => {
    const world = buildPreviewWorld();
    await world.GET();
    expect(mocks.renderDocumentoPdf).toHaveBeenCalledWith(
      expect.objectContaining({ numero: null, ano: null, previa: true }),
    );
  });

  it("a proposal that ALREADY has a number shows it without the preview notice", async () => {
    const world = buildPreviewWorld({ numero: 3, ano: 2026 });
    const res = await world.GET();
    expect(res.status).toBe(200);
    expect(mocks.renderDocumentoPdf).toHaveBeenCalledWith(
      expect.objectContaining({ numero: 3, ano: 2026 }),
    );
    expect(mocks.renderDocumentoPdf.mock.calls[0][0].previa).toBeUndefined();
  });

  it("without a confirmed template, returns 422 with the same reason as sending — never the legacy PDF", async () => {
    const world = buildPreviewWorld({ templateSlug: null });
    const res = await world.GET();
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe("validation_failed");
    expect(body.error.message).toContain("Choose and confirm the proposal's template before sending.");
    expect(mocks.renderDocumentoPdf).not.toHaveBeenCalled();
    expect(world.escritasEmPropostas).toEqual([]);
  });

  it("with a missing field, the preview opens (200, application/pdf) and shows [to be determined]", async () => {
    const world = buildPreviewWorld({ briefingJson: {} });
    const res = await world.GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(world.escritasEmPropostas).toEqual([]);
    const secoes = mocks.renderDocumentoPdf.mock.calls[0][0].secoes as Array<{ body: string }>;
    expect(secoes[0]?.body).toContain("[a definir]");
  });

  it("a proposal from ANOTHER organization returns 404 — the organization filter decides, and nothing is generated", async () => {
    const world = buildPreviewWorld({ organizacaoDaLinha: OTHER_ORG_ID });
    const res = await world.GET();
    expect(res.status).toBe(404);
    expect(mocks.renderDocumentoPdf).not.toHaveBeenCalled();
  });

  it("a role below agent (viewer) returns 403 and the PDF is not generated", async () => {
    const world = buildPreviewWorld({ papel: "viewer" });
    const res = await world.GET();
    expect(res.status).toBe(403);
    expect(mocks.renderDocumentoPdf).not.toHaveBeenCalled();
  });
});
