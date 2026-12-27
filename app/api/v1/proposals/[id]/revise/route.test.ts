import { beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "./route";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mocks: Record<string, any> = vi.hoisted(() => ({
  requireRole: vi.fn(),
  requireSupportWrite: vi.fn(),
  createAdminClient: vi.fn(),
  audit: vi.fn(),
  traduzir: vi.fn((txt: string) => txt),
  resolverItensDaProposta: vi.fn(),
}));

vi.mock("@/lib/proposals/entry-point", () => ({ ifProposalsDisabled: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: mocks.requireSupportWrite }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/i18n/dicionario", () => ({ translate: mocks.traduzir }));
vi.mock("@/lib/proposals/items", () => ({ resolveProposalItems: mocks.resolverItensDaProposta }));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const PROPOSAL_ID = "11111111-1111-4111-8111-111111111111";
const LEAD_ID = "66666666-6666-4666-8666-666666666666";
const CONTACT_ID = "77777777-7777-4777-8777-777777777777";
const CONVERSATION_ID = "88888888-8888-4888-8888-888888888888";

const ROLE_RANK: Record<string, number> = { viewer: 1, agent: 2, manager: 3, admin: 4 };

interface RevisionWorldOptions {
  papel?: keyof typeof ROLE_RANK;
  status?: string;
  numero?: number | null;
  ano?: number | null;
  versao?: number;
  /** The v2 INSERT collides (the deal already has another open draft — §5.3). */
  criacaoDaV2Colide23505?: boolean;
  /** Forces the v2 `crm_proposal_items` INSERT to fail. */
  itensDaV2Falham?: boolean;
  /** v1 has no items (v2 is created without items and without an error). */
  semItens?: boolean;
  /** The v1 item has product_id (it came from the catalog). */
  itemDeCatalogo?: boolean;
  /** CURRENT catalog price returned by the resolver — it may differ from the
   *  frozen price on v1 (important C4 review finding). */
  precoAtualDoCatalogoCents?: number;
  /** The resolver rejects (catalog product no longer exists or belongs to another organization). */
  resolucaoRecusa?: boolean;
  /** Currency already saved on v1 (D11). Default: "BRL". */
  moedaDaV1?: string;
  /** CURRENT catalog product currency (D11) — the mocked resolver rejects
   *  when it differs from the fourth argument (proposal currency). */
  moedaDoCatalogo?: string;
  templateSlug?: string | null;
  templateVersion?: number | null;
  templateSnapshot?: Record<string, unknown> | null;
  briefingJson?: Record<string, unknown> | null;
  secoesEditadas?: Record<string, string> | null;
}

function buildRevisionWorld(opts: RevisionWorldOptions = {}) {
  const role = opts.papel ?? "manager";
  const rank = ROLE_RANK[role] ?? 0;
  mocks.requireRole.mockImplementation(async (minRole: keyof typeof ROLE_RANK) => {
    const minRank = ROLE_RANK[minRole] ?? 0;
    return rank < minRank
      ? { ok: false, response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), { status: 403 }) }
      : { ok: true, user: { id: USER_ID, idioma: "pt-BR" }, org: { orgId: ORG_ID } };
  });
  mocks.requireSupportWrite.mockResolvedValue(null);

  const proposal = {
    id: PROPOSAL_ID,
    organization_id: ORG_ID,
    lead_id: LEAD_ID,
    contact_id: CONTACT_ID,
    conversation_id: CONVERSATION_ID,
    titulo: "Proposta de Teste",
    condicoes: "Terms",
    valid_until: "2026-12-31",
    total_cents: 500000,
    moeda: opts.moedaDaV1 ?? "BRL",
    pricing_status: "manual",
    status: opts.status ?? "enviada",
    numero: opts.numero ?? 42,
    ano: opts.ano ?? 2026,
    versao: opts.versao ?? 1,
    substitui_id: null,
    template_slug: opts.templateSlug ?? null,
    template_version: opts.templateVersion ?? null,
    template_snapshot: opts.templateSnapshot ?? null,
    briefing_json: opts.briefingJson ?? null,
    secoes_editadas: opts.secoesEditadas ?? null,
  };
  const item = {
    id: "item-1",
    organization_id: ORG_ID,
    proposal_id: PROPOSAL_ID,
    product_id: opts.itemDeCatalogo ? "prod-1" : null,
    descricao: "Service",
    quantidade: 1,
    preco_unitario_cents: 500000,
    desconto_cents: 0,
    position: 1000,
  };

  mocks.resolverItensDaProposta.mockImplementation(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async (_db: unknown, _orgId: string, inputItems: any[], proposalCurrency?: string) => {
      if (opts.resolucaoRecusa) {
        return { ok: false, motivo: "Produto não encontrado no catálogo desta organização." };
      }
      // D11 — the mock mirrors the real invariant: reject an item when catalog
      // currency differs from proposal currency (the fourth argument).
      if (opts.moedaDoCatalogo !== undefined && proposalCurrency !== opts.moedaDoCatalogo) {
        return { ok: false, motivo: `Produto do item "Serviço" está com moeda ${opts.moedaDoCatalogo}, mas esta proposta é em ${proposalCurrency}.` };
      }
      const resolvedPrice = opts.precoAtualDoCatalogoCents ?? 500000;
      const resolvedItems = inputItems.map((it) => ({
        ...it,
        preco_unitario_cents: it.product_id ? resolvedPrice : it.preco_unitario_cents,
      }));
      const totalCents = resolvedItems.reduce(
        (total: number, it: { preco_unitario_cents: number | null; quantidade: number; desconto_cents: number }) =>
          total + (it.preco_unitario_cents ?? 0) * it.quantidade - it.desconto_cents,
        0,
      );
      return {
        ok: true,
        itens: resolvedItems,
        totalCents,
        pricingStatus: resolvedItems.some((it: { product_id: string | null }) => it.product_id) ? "catalog" : "manual",
      };
    },
  );

  let createdProposal: Record<string, unknown> | null = null;
  let copiedItems: Array<Record<string, unknown>> | null = null;
  let deletedProposalId: string | null = null;
  const updateCalls: Array<unknown> = [];

  mocks.createAdminClient.mockReturnValue({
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
          insert: (data: unknown) => ({
            select: () => ({
              single: async () => {
                if (opts.criacaoDaV2Colide23505) return { data: null, error: { code: "23505", message: "colisao" } };
                createdProposal = { ...(data as object), id: "v2-id-nova" };
                return { data: createdProposal, error: null };
              },
            }),
          }),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          update: (data: any) => {
            updateCalls.push(data);
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const chain: any = {
              eq: () => chain,
              then(resolve: (r: { error: null }) => void) {
                resolve({ error: null });
              },
            };
            return chain;
          },
          delete: () => {
            let targetId: string | null = null;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const chain: any = {
              eq(field: string, value: unknown) {
                if (field === "id") targetId = value as string;
                return chain;
              },
              then(resolve: (r: { error: null }) => void) {
                deletedProposalId = targetId;
                resolve({ error: null });
              },
            };
            return chain;
          },
        };
      }
      if (table === "crm_proposal_items") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: async () => ({ data: opts.semItens ? [] : [item], error: null }),
              }),
            }),
          }),
          insert: (data: unknown) => {
            if (opts.itensDaV2Falham) return { error: { message: "boom" } };
            copiedItems = data as Array<Record<string, unknown>>;
            return { error: null };
          },
        };
      }
      throw new Error(`Tabela desconhecida: ${table}`);
    },
  });

  return {
    get propostaCriada() { return createdProposal; },
    get itensCopiados() { return copiedItems; },
    get propostaDeletadaId() { return deletedProposalId; },
    get updateChamadas() { return updateCalls; },
    capturedInsert: () => createdProposal,
    async POST() {
      const { POST } = await import("./route");
      return POST(new Request("http://x") as never, { params: Promise.resolve({ id: PROPOSAL_ID }) });
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("POST /api/v1/proposals/[id]/revise", () => {
  it("a sent proposal creates v2 as a draft, inherits numero/ano, and copies items; v1 REMAINS sent", async () => {
    const world = buildRevisionWorld({ status: "enviada" });
    const res = await world.POST();
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.data.id).toBe("v2-id-nova");
    // v1 must NOT be updated to 'substituida' here — only v2 is inserted.
    expect(world.updateChamadas).toHaveLength(0);
    expect(world.propostaCriada).toMatchObject({
      status: "rascunho", numero: 42, ano: 2026, versao: 2, substitui_id: PROPOSAL_ID,
    });
    expect(world.itensCopiados).toHaveLength(1);
    expect(world.itensCopiados?.[0]).toMatchObject({ proposal_id: "v2-id-nova", descricao: "Service" });
  });

  it("v2 inherits template_slug/template_version/template_snapshot/briefing_json from v1 (M5 — M0 review finding)", async () => {
    const { capturedInsert } = buildRevisionWorld({
      templateSlug: "catalogo_imobiliario",
      templateVersion: 3,
      templateSnapshot: { titulo: "Catálogo Imobiliário" },
      briefingJson: { escopo: "catálogo com filtros" },
    });
    const res = await POST(new Request("http://x", { method: "POST" }) as never, { params: Promise.resolve({ id: PROPOSAL_ID }) });
    expect(res.status).toBe(201);
    expect(capturedInsert()).toMatchObject({
      template_slug: "catalogo_imobiliario",
      template_version: 3,
      template_snapshot: { titulo: "Catálogo Imobiliário" },
      briefing_json: { escopo: "catálogo com filtros" },
    });
  });

  it("v1 without a template (template_slug null) creates v2 without one and does not throw", async () => {
    buildRevisionWorld({ templateSlug: null });
    const res = await POST(new Request("http://x", { method: "POST" }) as never, { params: Promise.resolve({ id: PROPOSAL_ID }) });
    expect(res.status).toBe(201);
  });

  it("v2 inherits secoes_editadas from v1 (M6 — otherwise manual section edits are lost on revision)", async () => {
    const { capturedInsert } = buildRevisionWorld({
      secoesEditadas: { resumo: "Texto escrito à mão pelo gestor." },
    });
    const res = await POST(new Request("http://x", { method: "POST" }) as never, { params: Promise.resolve({ id: PROPOSAL_ID }) });
    expect(res.status).toBe(201);
    expect(capturedInsert()).toMatchObject({
      secoes_editadas: { resumo: "Texto escrito à mão pelo gestor." },
    });
  });

  it("v1 without edited sections creates v2 with secoes_editadas null and does not throw (Review Focus)", async () => {
    buildRevisionWorld({ secoesEditadas: null });
    const res = await POST(new Request("http://x", { method: "POST" }) as never, { params: Promise.resolve({ id: PROPOSAL_ID }) });
    expect(res.status).toBe(201);
  });

  it("accepts `motivo` in the body and saves it to version_reason", async () => {
    const { capturedInsert } = buildRevisionWorld();
    const req = new Request("http://x", { method: "POST", body: JSON.stringify({ motivo: "cliente pediu novo prazo" }) });
    const res = await POST(req as never, { params: Promise.resolve({ id: PROPOSAL_ID }) });
    expect(res.status).toBe(201);
    expect(capturedInsert()).toMatchObject({ version_reason: "cliente pediu novo prazo" });
  });

  it("works without a body — version_reason remains null (Review Focus)", async () => {
    const { capturedInsert } = buildRevisionWorld();
    const res = await POST(new Request("http://x", { method: "POST" }) as never, { params: Promise.resolve({ id: PROPOSAL_ID }) });
    expect(res.status).toBe(201);
    expect(capturedInsert()).toMatchObject({ version_reason: null });
  });

  it("a draft proposal returns 409 because it is already editable through PATCH", async () => {
    const world = buildRevisionWorld({ status: "rascunho", numero: null, ano: null });
    const res = await world.POST();
    expect(res.status).toBe(409);
    expect(world.propostaCriada).toBeNull();
  });

  it("an accepted/rejected/expired/cancelled proposal returns 409", async () => {
    for (const status of ["aceita", "recusada", "vencida", "cancelada"]) {
      const world = buildRevisionWorld({ status, numero: status === "aceita" ? 42 : null, ano: status === "aceita" ? 2026 : null });
      const res = await world.POST();
      expect(res.status).toBe(409);
      expect(world.propostaCriada).toBeNull();
    }
  });

  it("the deal already has ANOTHER open draft (global unique index, §5.3): returns 409 and writes nothing", async () => {
    const world = buildRevisionWorld({ status: "enviada", criacaoDaV2Colide23505: true });
    const res = await world.POST();
    expect(res.status).toBe(409);
    expect(world.propostaCriada).toBeNull();
  });

  it("if copying items fails, the new v2 is DELETED and v1 remains intact", async () => {
    const world = buildRevisionWorld({ status: "enviada", itensDaV2Falham: true });
    const res = await world.POST();
    expect(res.status).toBe(500);
    expect(world.propostaDeletadaId).toBe("v2-id-nova");
    expect(world.updateChamadas).toHaveLength(0);
  });

  it("a catalog item's v2 price comes from the resolver (CURRENT price), not the frozen v1 price (important C4 review finding)", async () => {
    const world = buildRevisionWorld({ status: "enviada", itemDeCatalogo: true, precoAtualDoCatalogoCents: 700000 });
    const res = await world.POST();
    expect(res.status).toBe(201);
    expect(mocks.resolverItensDaProposta).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      expect.arrayContaining([expect.objectContaining({ product_id: "prod-1", preco_unitario_cents: 500000 })]),
      "BRL",
    );
    expect(world.itensCopiados?.[0]).toMatchObject({ preco_unitario_cents: 700000 });
    expect(world.propostaCriada).toMatchObject({ total_cents: 700000, pricing_status: "catalog" });
  });

  it("the resolver rejects a product no longer in the catalog: returns 422 and writes nothing", async () => {
    const world = buildRevisionWorld({ status: "enviada", itemDeCatalogo: true, resolucaoRecusa: true });
    const res = await world.POST();
    expect(res.status).toBe(422);
    expect(world.propostaCriada).toBeNull();
  });

  it("v1 is in USD and the product has since changed to BRL in the catalog: returns 422 and v2 is not created (D11)", async () => {
    const world = buildRevisionWorld({ status: "enviada", itemDeCatalogo: true, moedaDaV1: "USD", moedaDoCatalogo: "BRL" });
    const res = await world.POST();
    expect(res.status).toBe(422);
    expect(world.propostaCriada).toBeNull();
    // v2 inherits v1's currency: the resolver receives the CHAIN currency.
    expect(mocks.resolverItensDaProposta).toHaveBeenCalledWith(
      expect.anything(),
      ORG_ID,
      expect.anything(),
      "USD",
    );
  });

  it("agent role (below manager) returns 403", async () => {
    const world = buildRevisionWorld({ papel: "agent", status: "enviada" });
    const res = await world.POST();
    expect(res.status).toBe(403);
    expect(world.propostaCriada).toBeNull();
  });
});
