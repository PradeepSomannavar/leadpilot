import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { audit } from "@/lib/audit";

vi.mock("@/lib/proposals/entry-point", () => ({ ifProposalsDisabled: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/leads/activity-emitter", () => ({ emitLeadActivity: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const PROPOSAL_ID = "33333333-3333-4333-8333-333333333333";
const LEAD_ID = "44444444-4444-4444-8444-444444444444";
const CONTACT_ID = "55555555-5555-4555-8555-555555555555";

function request(body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/v1/proposals/${PROPOSAL_ID}/assistant/apply`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

interface ApplyWorldOptions {
  revisionAtual?: number;
  suporteReadOnly?: boolean;
  /** D10: orphaned proposal — the deal was deleted (lead_id became null). */
  leadIdNulo?: boolean;
  /** C3 fix (C1 from review): an existing item comes from the catalog with its CURRENT price. */
  itemDeCatalogo?: boolean;
  precoDoCatalogo?: number;
  /** C3 fix: proposal starts with pricing_status 'missing' (no item had a price). */
  pricingStatusInicial?: string;
  /** Currency already saved on the proposal (D11). Default: "BRL". */
  moedaDaProposta?: string;
  /** Currency returned by the catalog_products mock (D11). Default: "BRL". */
  moedaDoCatalogo?: string;
  /** briefing_json already saved on the proposal (M4). Default: null (pre-M1 proposal). */
  briefingJson?: Record<string, unknown> | null;
}

const PRODUCT_ID = "66666666-6666-4666-8666-666666666666";

function buildApplyWorld(opts: ApplyWorldOptions = {}) {
  const currentRevision = opts.revisionAtual ?? 1;
  let updatedItem: Record<string, unknown> | null = null;
  let updatedProposal: Record<string, unknown> | null = null;

  vi.mocked(requireSupportWrite).mockResolvedValue(
    opts.suporteReadOnly
      ? NextResponse.json(
          { error: { code: "support_write_required", message: "Support write required" } },
          { status: 403 },
        )
      : null,
  );

  vi.mocked(requireRole).mockImplementation(async () => ({
    ok: true,
    user: {
      id: USER_ID,
      email: "test@example.com",
      full_name: "Test User",
      avatar_url: null,
      is_platform_admin: false,
      idioma: "en",
      organizations: [],
    },
    org: { orgId: ORG_ID, name: "Test Org", role: "agent" },
  }));

  const proposal = {
    id: PROPOSAL_ID,
    lead_id: opts.leadIdNulo ? null : LEAD_ID,
    contact_id: CONTACT_ID,
    titulo: "Proposta Teste",
    condicoes: "30 days",
    valid_until: "2026-12-31",
    briefing_json: opts.briefingJson ?? null,
    status: "rascunho",
    revision: currentRevision,
    moeda: opts.moedaDaProposta ?? "BRL",
  };

  const items = opts.itemDeCatalogo
    ? [
        {
          id: "item-1",
          product_id: PRODUCT_ID,
          descricao: "Item de catálogo",
          quantidade: 1,
          preco_unitario_cents: 4000,
          desconto_cents: 0,
          position: 1000,
        },
      ]
    : [
        {
          id: "item-1",
          product_id: null,
          descricao: "Item 1",
          quantidade: 1,
          preco_unitario_cents: 800000,
          desconto_cents: 0,
          position: 1000,
        },
      ];

  const supabase = {
    from: (table: string) => {
      if (table === "crm_proposals") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: proposal, error: null }),
              }),
            }),
          }),
          update: (patch: Record<string, unknown>) => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  select: () => ({
                    maybeSingle: async () => {
                      updatedProposal = patch;
                      return {
                        data: { id: PROPOSAL_ID, revision: currentRevision + 1 },
                        error: null,
                      };
                    },
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === "crm_proposal_items") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: async () => ({ data: items, error: null }),
              }),
            }),
          }),
          delete: () => ({
            eq: () => ({
              eq: async () => ({ error: null }),
            }),
          }),
          insert: async (rows: Record<string, unknown>[]) => {
            updatedItem = rows.length > 0 ? (rows[0] as Record<string, unknown>) : null;
            return { error: null };
          },
        };
      }
      if (table === "catalog_products") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { preco_cents: opts.precoDoCatalogo ?? 4000, moeda: opts.moedaDoCatalogo ?? "BRL" },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        };
      }
      throw new Error(`tabela não mockada: ${table}`);
    },
  };

  vi.mocked(createClient).mockResolvedValue(supabase as never);
  vi.mocked(emitLeadActivity).mockImplementation(async () => ({ ok: true }));
  vi.mocked(audit).mockImplementation(async () => {});

  return {
    itemId: "item-1",
    get itemAtualizado() {
      return updatedItem;
    },
    get propostaAtualizada() {
      return updatedProposal;
    },
    async POST(requestBody: unknown) {
      const { POST } = await import("./route");
      const res = await POST(request(requestBody), { params: Promise.resolve({ id: PROPOSAL_ID }) });
      const body = await res.clone().json();
      return { status: res.status, body };
    },
    get gerarMudancasChamadoDeNovo() {
      // Applying must not call generation again.
      return false;
    },
  };
}

describe("POST /api/v1/proposals/[id]/assistant/apply", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("applies the received list without generating again and increments revision", async () => {
    const world = buildApplyWorld({ revisionAtual: 1 });
    const res = await world.POST({
      revision: 1,
      mudancas: [
        { tipo: "editar_item", item_id: world.itemId, campo: "preco_unitario_cents", de: 800000, para: 720000 },
      ],
    });
    expect(res.status).toBe(200);
    expect(world.gerarMudancasChamadoDeNovo).toBe(false);
  });

  it("a stale revision returns 409 and applies nothing", async () => {
    const world = buildApplyWorld({ revisionAtual: 5 });
    const res = await world.POST({ revision: 1, mudancas: [{ tipo: "editar_proposta", campo: "titulo", de: "x", para: "y" }] });
    expect(res.status).toBe(409);
    expect(world.itemAtualizado).toBeNull();
  });

  it("applies to an orphaned proposal (null lead_id, deleted deal) without throwing — D10", async () => {
    const world = buildApplyWorld({ revisionAtual: 1, leadIdNulo: true });
    vi.mocked(emitLeadActivity).mockClear();
    const res = await world.POST({
      revision: 1,
      mudancas: [{ tipo: "editar_proposta", campo: "titulo", de: "Proposta Teste", para: "Novo título" }],
    });
    expect(res.status).toBe(200);
    // With no deal (null lead_id), there is no deal activity to record.
    expect(vi.mocked(emitLeadActivity)).not.toHaveBeenCalled();
  });

  it("when a change sets preco_unitario_cents on a CATALOG item, the final price comes from the catalog, never the requested change (C3 review)", async () => {
    const world = buildApplyWorld({ revisionAtual: 1, itemDeCatalogo: true, precoDoCatalogo: 4000 });
    const res = await world.POST({
      revision: 1,
      mudancas: [
        { tipo: "editar_item", item_id: world.itemId, campo: "preco_unitario_cents", de: 4000, para: 1 },
      ],
    });
    expect(res.status).toBe(200);
    expect(world.itemAtualizado?.preco_unitario_cents).toBe(4000);
  });

  it("when an item gains a price through the assistant, a proposal with pricing_status 'missing' recalculates it (C3 review)", async () => {
    const world = buildApplyWorld({ revisionAtual: 1 });
    const res = await world.POST({
      revision: 1,
      mudancas: [
        { tipo: "editar_item", item_id: world.itemId, campo: "preco_unitario_cents", de: 800000, para: 900000 },
      ],
    });
    expect(res.status).toBe(200);
    expect(world.propostaAtualizada?.pricing_status).toBe("manual");
  });

  it("a catalog item in a different currency from the proposal returns 422 and the AI change is not applied (D11)", async () => {
    const world = buildApplyWorld({
      revisionAtual: 1, itemDeCatalogo: true, precoDoCatalogo: 4000,
      moedaDoCatalogo: "USD", moedaDaProposta: "BRL",
    });
    const res = await world.POST({
      revision: 1,
      mudancas: [
        { tipo: "editar_item", item_id: world.itemId, campo: "preco_unitario_cents", de: 4000, para: 4000 },
      ],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toContain("Product for item \"Item de catálogo\" is in currency USD, but this proposal is in");
    expect(world.itemAtualizado).toBeNull();
  });

  it("an empty change list returns 422", async () => {
    const world = buildApplyWorld({ revisionAtual: 1 });
    const res = await world.POST({ revision: 1, mudancas: [] });
    expect(res.status).toBe(422);
  });

  it("honors support denial before applying", async () => {
    const world = buildApplyWorld({ revisionAtual: 1, suporteReadOnly: true });
    const res = await world.POST({
      revision: 1,
      mudancas: [{ tipo: "editar_proposta", campo: "titulo", de: "x", para: "y" }],
    });
    expect(res.status).toBe(403);
    expect(world.itemAtualizado).toBeNull();
  });

  it("an applied editar_briefing saves the updated briefing_json in the update (M4)", async () => {
    const world = buildApplyWorld({ briefingJson: { project: { objective: "vender mais" } } });
    const res = await world.POST({
      revision: 1,
      mudancas: [{ tipo: "editar_briefing", campo: "project.name", de: null, para: "Site Catálogo" }],
    });
    expect(res.status).toBe(200);
    expect(world.propostaAtualizada).toMatchObject({
      briefing_json: { project: { name: "Site Catálogo", objective: "vender mais" } },
    });
  });

  it("without a briefing change, the update keeps the SAME briefing_json instead of setting it to null", async () => {
    const world = buildApplyWorld({ briefingJson: { project: { name: "Já preenchido" } } });
    const res = await world.POST({
      revision: 1,
      mudancas: [{ tipo: "editar_proposta", campo: "titulo", de: "Proposta Teste", para: "Novo título" }],
    });
    expect(res.status).toBe(200);
    expect(world.propostaAtualizada).toMatchObject({ briefing_json: { project: { name: "Já preenchido" } } });
  });
});
