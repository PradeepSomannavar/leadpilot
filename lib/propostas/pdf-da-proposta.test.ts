// lib/propostas/pdf-da-proposta.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CampoFaltando } from "./documento/documento-da-proposta";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mocks: Record<string, any> = vi.hoisted(() => ({
  montarDocumentoDaProposta: vi.fn(),
  renderDocumentoPdf: vi.fn(),
  marcaDaOrganizacaoParaPdf: vi.fn(),
}));

const state: { camposFaltando: CampoFaltando[] } = vi.hoisted(() => ({ camposFaltando: [] }));

vi.mock("./documento/documento-da-proposta", async (importOriginal) => {
  const original = (await importOriginal()) as Record<string, unknown>;
  return { ...original, montarDocumentoDaProposta: mocks.montarDocumentoDaProposta };
});
vi.mock("./documento/pdf-do-documento", () => ({ renderDocumentoPdf: mocks.renderDocumentoPdf }));
vi.mock("./marca-da-organizacao-para-pdf", () => ({
  marcaDaOrganizacaoParaPdf: mocks.marcaDaOrganizacaoParaPdf,
}));

import { montarPdfDaProposta, type PropostaParaPdf } from "./pdf-da-proposta";

const ORG_ID = "22222222-2222-4222-8222-222222222222";

function proposalBase(slug: string | null): PropostaParaPdf {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    contact_id: "contato-1",
    titulo: "Site da imobiliária",
    versao: 1,
    condicoes: "50% no aceite",
    template_slug: slug,
    secoes_editadas: null,
    briefing_json: { project: { name: "Site da imobiliária" } },
    total_cents: 350000,
    moeda: "BRL",
    prazo_dias_uteis: 30,
    valid_until: "2026-12-31",
    created_at: "2026-09-26T00:00:00.000Z",
  };
}

function buildAdmin() {
  return {
    from: vi.fn((table: string) => {
      if (table === "crm_proposal_items") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: async () => ({
                  data: [
                    {
                      descricao: "Site institucional",
                      quantidade: 1,
                      preco_unitario_cents: 350000,
                      desconto_cents: 0,
                      product_id: null,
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
                maybeSingle: async () => ({
                  data: { name: "Maria", display_name: "Maria", email: null, phone_number: null },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      throw new Error(`tabela inesperada no mock: ${table}`);
    }),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  state.camposFaltando = [];
  mocks.montarDocumentoDaProposta.mockImplementation(
    async (_db: unknown, _org: string, proposal: PropostaParaPdf) => {
      if (!proposal.template_slug) return null;
      return {
        modelo: { slug: proposal.template_slug },
        secoes: [{ id: "resumo", body: "Projeto: [a definir]", faltantes: [] }],
        pendencias: state.camposFaltando.map((c) => c.caminho),
        camposFaltando: state.camposFaltando,
      };
    },
  );
  mocks.marcaDaOrganizacaoParaPdf.mockResolvedValue({ appName: "Loja X", accentHex: "#111111", logoUrl: null });
  mocks.renderDocumentoPdf.mockImplementation(async () => Buffer.from("%PDF-1.4 proposta"));
});

describe("montarPdfDaProposta", () => {
  it("without permitirPendencias, field faltando rejection with the reason", async () => {
    state.camposFaltando = [
      { caminho: "project.name", rotulo: "Project name", onde: "briefing", secoes: ["resumo"] },
    ];
    const result = await montarPdfDaProposta(buildAdmin() as never, ORG_ID, proposalBase("site"), {
      numero: 1,
      ano: 2026,
      t: (text: string) => text,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.motivo).toContain("1 document field(s) are missing before sending:");
    expect(mocks.renderDocumentoPdf).not.toHaveBeenCalled();
  });

  it("with permitirPendencias, field faltando returns ok", async () => {
    state.camposFaltando = [
      { caminho: "project.name", rotulo: "Project name", onde: "briefing", secoes: ["resumo"] },
    ];
    const result = await montarPdfDaProposta(buildAdmin() as never, ORG_ID, proposalBase("site"), {
      numero: 1,
      ano: 2026,
      t: (text: string) => text,
      permitirPendencias: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.buffer.length).toBeGreaterThan(0);
    expect(mocks.renderDocumentoPdf).toHaveBeenCalled();
  });

  it("without model rejection nos dois cases", async () => {
    const admin = buildAdmin() as never;
    const withoutOption = await montarPdfDaProposta(admin, ORG_ID, proposalBase(null), {
      numero: null,
      ano: null,
      t: (text: string) => text,
    });
    expect(withoutOption.ok).toBe(false);
    if (!withoutOption.ok) expect(withoutOption.motivo).toContain("Choose and confirm the proposal's template before sending.");

    const withOption = await montarPdfDaProposta(admin, ORG_ID, proposalBase(null), {
      numero: null,
      ano: null,
      t: (text: string) => text,
      permitirPendencias: true,
    });
    expect(withOption.ok).toBe(false);
    if (!withOption.ok) expect(withOption.motivo).toContain("Choose and confirm the proposal's template before sending.");
    expect(mocks.renderDocumentoPdf).not.toHaveBeenCalled();
  });
});
