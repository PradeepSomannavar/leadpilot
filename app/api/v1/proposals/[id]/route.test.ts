import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  createClient: vi.fn(),
  audit: vi.fn(),
  requireSupportWrite: vi.fn(),
  resolverAvisoDeRevisaoSeProntaOuEncerrada: vi.fn(),
}));

vi.mock("@/lib/propostas/porta", () => ({ sePropostasDesligadas: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: mocks.requireSupportWrite }));
vi.mock("@/lib/propostas/aviso-de-revisao", () => ({ resolverAvisoDeRevisaoSeProntaOuEncerrada: mocks.resolverAvisoDeRevisaoSeProntaOuEncerrada }));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG_ID = "33333333-3333-4333-8333-333333333333";
const PROPOSAL_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_PROPOSAL_ID = "55555555-5555-4555-8555-555555555555";
const ITEM_ID = "66666666-6666-4666-8666-666666666666";
const PRODUCT_ID = "77777777-7777-4777-8777-777777777777";
const MISSING_PRODUCT = "88888888-8888-4888-8888-888888888888";
const item = {
  product_id: null,
  descricao: "Website",
  quantidade: 1,
  preco_unitario_cents: 700000,
  desconto_cents: 0,
  position: 1000,
};

type Row = Record<string, unknown>;
type Operation = "select" | "update" | "delete" | "insert";
interface Query {
  tabela: string;
  operacao: Operation;
  filtros: Map<string, unknown>;
}
interface WorldOptions {
  revisionAtual?: number;
  status?: string;
  outraOrg?: boolean;
  ausente?: boolean;
  falha?: "proposta.select" | "proposta.update" | "itens.select" | "itens.delete" | "itens.insert";
  /** Price the catalog_products mock returns; null = the product does not resolve. */
  precoDoCatalogo?: number | null;
  /** Currency the catalog_products mock returns (D11). Default: "BRL". */
  moedaDoCatalogo?: string;
  /** Currency of the proposal already recorded (D11). Default: "BRL". */
  moedaDaProposta?: string;
  /** Items returned by the items SELECT (GET and the PATCH base). Default: the 4 fixed ones. */
  itensFixos?: Row[];
  /** CURRENT price per product_id for the GET's `.in` (N4). Missing id = deleted product. */
  precosAtuaisDoCatalogo?: Record<string, number>;
}

function buildEditWorld(opts: WorldOptions = {}) {
  const proposal: Row = {
    id: PROPOSAL_ID,
    organization_id: opts.outraOrg ? OTHER_ORG_ID : ORG_ID,
    revision: opts.revisionAtual ?? 1,
    status: opts.status ?? "rascunho",
    titulo: "Site institucional",
    condicoes: "Entrada de 50%",
    valid_until: "2026-10-01",
    total_cents: 300,
    moeda: opts.moedaDaProposta ?? "BRL",
  };
  let updatedProposal: Row | null = null;
  let items: Row[] = opts.itensFixos ?? [
    { ...item, id: ITEM_ID, organization_id: ORG_ID, proposal_id: PROPOSAL_ID, descricao: "Segundo", position: 2000, preco_unitario_cents: 200 },
    { ...item, organization_id: ORG_ID, proposal_id: PROPOSAL_ID, descricao: "Primeiro", position: 1000, preco_unitario_cents: 100 },
    { ...item, organization_id: ORG_ID, proposal_id: OTHER_PROPOSAL_ID, descricao: "Outra proposta" },
    { ...item, organization_id: OTHER_ORG_ID, proposal_id: OTHER_PROPOSAL_ID, descricao: "Outra organização" },
  ];
  const queries: Query[] = [];
  const inserted: Row[] = [];
  mocks.createClient.mockResolvedValue({
    from(table: string) {
      // Catalog price (C3): select→eq→eq→eq→maybeSingle. It does not enter the
      // `consultas` list — it is an auxiliary read, not a write of the edit.
      if (table === "catalog_products") {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const catalogChain: any = {
          eq: () => catalogChain,
          // N4 — the GET fetches the CURRENT prices in a batch: select→eq→in.
          in: async (_field: string, ids: string[]) => ({
            data: ids.flatMap((pid) => {
              const price = opts.precosAtuaisDoCatalogo?.[pid];
              return price === undefined ? [] : [{ id: pid, preco_cents: price }];
            }),
            error: null,
          }),
          maybeSingle: async () => (
            opts.precoDoCatalogo === undefined || opts.precoDoCatalogo === null
              ? { data: null, error: null }
              : { data: { preco_cents: opts.precoDoCatalogo, moeda: opts.moedaDoCatalogo ?? "BRL" }, error: null }
          ),
        };
        return { select: () => catalogChain };
      }
      const stmt: Query = { tabela: table, operacao: "select", filtros: new Map() };
      queries.push(stmt);
      let update: Row = {};
      let rows: Row[] = [];
      let orderBy: string | undefined;
      const matches = (row: Row) => [...stmt.filtros].every(([field, value]) => row[field] === value);
      const executar = async () => {
        const prefix = table === "crm_proposals" ? "proposta" : "itens";
        if (opts.falha === `${prefix}.${stmt.operacao}`) {
          return { data: null, error: { message: "Falha simulada" } };
        }
        if (table === "crm_proposals") {
          if (opts.ausente || !matches(proposal)) return { data: null, error: null };
          if (stmt.operacao === "update") {
            Object.assign(proposal, Object.fromEntries(Object.entries(update).filter(([, value]) => value !== undefined)));
            updatedProposal = { ...proposal };
          }
          return { data: { ...proposal }, error: null };
        }
        if (table !== "crm_proposal_items") throw new Error(`Tabela inesperada: ${table}`);
        if (stmt.operacao === "delete") items = items.filter((row) => !matches(row));
        if (stmt.operacao === "insert") {
          if (rows.some((row) => row.organization_id !== proposal.organization_id)) {
            return { data: null, error: { message: "Organização obrigatória e consistente" } };
          }
          inserted.push(...rows);
          items.push(...rows);
        }
        const found = items.filter(matches);
        if (orderBy) {
          const field = orderBy;
          found.sort((a, b) => Number(a[field]) - Number(b[field]));
        }
        return { data: found, error: null };
      };
      const query = {
        select: () => query,
        update: (values: Row) => { stmt.operacao = "update"; update = values; return query; },
        delete: () => { stmt.operacao = "delete"; return query; },
        insert: (values: Row[]) => { stmt.operacao = "insert"; rows = values; return query; },
        eq: (field: string, value: unknown) => { stmt.filtros.set(field, value); return query; },
        order: (field: string) => { orderBy = field; return query; },
        maybeSingle: executar,
        then: <T>(resolve: (result: Awaited<ReturnType<typeof executar>>) => T) => executar().then(resolve),
      };
      return query;
    },
  });
  return {
    consultas: queries,
    inseridos: inserted,
    get propostaAtualizada() { return updatedProposal; },
    get itens() { return items; },
    async PATCH(body: unknown, id = PROPOSAL_ID, rawJson?: string) {
      const { PATCH } = await import("./route");
      return PATCH(new NextRequest(`http://localhost/api/v1/proposals/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: rawJson ?? JSON.stringify(body),
      }), { params: Promise.resolve({ id }) });
    },
    async GET(id = PROPOSAL_ID) {
      const { GET } = await import("./route");
      return GET(new NextRequest(`http://localhost/api/v1/proposals/${id}`), { params: Promise.resolve({ id }) });
    },
    async DELETE(id = PROPOSAL_ID) {
      const { DELETE } = await import("./route");
      return DELETE(new NextRequest(`http://localhost/api/v1/proposals/${id}`, { method: "DELETE" }), { params: Promise.resolve({ id }) });
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireRole.mockResolvedValue({ ok: true, user: { id: USER_ID, idioma: "pt-BR" }, org: { orgId: ORG_ID } });
  mocks.requireSupportWrite.mockResolvedValue(null);
  mocks.audit.mockResolvedValue(undefined);
});

describe("PATCH /api/v1/proposals/[id]", () => {
  it("with the correct revision, replaces items and fields, recalculates the total, and increments revision", async () => {
    const world = buildEditWorld();
    const res = await world.PATCH({ revision: 1, titulo: "Site institucional v2", condicoes: null, valid_until: null, itens: [item] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { id: PROPOSAL_ID, revision: 2, total_cents: 700000 } });
    expect(world.propostaAtualizada).toMatchObject({ titulo: "Site institucional v2", condicoes: null, valid_until: null, revision: 2, total_cents: 700000 });
    expect(world.itens.filter((row) => row.proposal_id === PROPOSAL_ID)).toEqual([{ ...item, proposal_id: PROPOSAL_ID, organization_id: ORG_ID }]);
    expect(mocks.requireRole).toHaveBeenCalledWith("agent", expect.objectContaining({ resource: "crm_proposals" }));
    expect(mocks.audit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: "proposal.edited", organizationId: ORG_ID, actorUserId: USER_ID, resourceId: PROPOSAL_ID, requestId: res.headers.get("X-Request-Id") }));
  });

  it("editing items with product_id RECALCULATES the price from the current catalog instead of reusing the old price (Review Focus 4)", async () => {
    // mock catalog_products.preco_cents = 4000 at the time of the PATCH (different
    // than what the proposal had recorded before).
    const world = buildEditWorld({ precoDoCatalogo: 4000 });
    const res = await world.PATCH({
      revision: 1,
      itens: [{ product_id: PRODUCT_ID, descricao: "x", quantidade: 1, preco_unitario_cents: 111, desconto_cents: 0, position: 1000 }],
    });
    expect(res.status).toBe(200);
    expect(world.inseridos).toEqual(
      expect.arrayContaining([expect.objectContaining({ preco_unitario_cents: 4000 })]),
    );
  });

  it("editing to a product_id absent from the organization returns 422; old items are NOT deleted", async () => {
    const world = buildEditWorld({ precoDoCatalogo: null });
    const before = [...world.itens];
    const res = await world.PATCH({
      revision: 1,
      itens: [{ product_id: MISSING_PRODUCT, descricao: "x", quantidade: 1, preco_unitario_cents: 100, desconto_cents: 0, position: 1000 }],
    });
    expect(res.status).toBe(422);
    expect(world.itens).toEqual(before);
    expect(world.propostaAtualizada).toBeNull();
    expect(world.consultas.some((q) => q.tabela === "crm_proposal_items" && q.operacao === "delete")).toBe(false);
  });

  it("a catalog item in a different currency from the saved proposal returns 422; old items are NOT deleted (D11)", async () => {
    const world = buildEditWorld({ precoDoCatalogo: 4000, moedaDoCatalogo: "USD", moedaDaProposta: "BRL" });
    const before = [...world.itens];
    const res = await world.PATCH({
      revision: 1,
      itens: [{ product_id: PRODUCT_ID, descricao: "x", quantidade: 1, preco_unitario_cents: 100, desconto_cents: 0, position: 1000 }],
    });
    expect(res.status).toBe(422);
    expect(world.itens).toEqual(before);
    expect(world.propostaAtualizada).toBeNull();
    expect(world.consultas.some((q) => q.tabela === "crm_proposal_items" && q.operacao === "delete")).toBe(false);
  });

  it("editing an item to no price (null) sets and PERSISTS pricing_status as missing", async () => {
    const world = buildEditWorld();
    const res = await world.PATCH({
      revision: 1,
      itens: [{ product_id: null, descricao: "x", quantidade: 1, preco_unitario_cents: null, desconto_cents: 0, position: 1000 }],
    });
    expect(res.status).toBe(200);
    expect(world.propostaAtualizada).toMatchObject({ pricing_status: "missing" });
  });

  it("after successfully editing items, attempts to resolve the review notice", async () => {
    const world = buildEditWorld();
    const res = await world.PATCH({ revision: 1, itens: [item] });
    expect(res.status).toBe(200);
    expect(mocks.resolverAvisoDeRevisaoSeProntaOuEncerrada).toHaveBeenCalledWith(expect.anything(), ORG_ID, PROPOSAL_ID);
  });

  it("a stale revision returns 409 without changing the proposal or items", async () => {
    const world = buildEditWorld({ revisionAtual: 3 });
    const before = [...world.itens];
    const res = await world.PATCH({ revision: 1, itens: [] });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { code: "proposal_context_stale" } });
    expect(world.propostaAtualizada).toBeNull();
    expect(world.itens).toEqual(before);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it.each(["enviada", "aceita", "recusada", "vencida", "cancelada", "substituida"])("status=%s rejects PATCH without touching items", async (status) => {
    const world = buildEditWorld({ status });
    const before = [...world.itens];
    expect((await world.PATCH({ revision: 1, itens: [] })).status).toBe(409);
    expect(world.propostaAtualizada).toBeNull();
    expect(world.itens).toEqual(before);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("preserves items from other proposals/organizations and ignores links supplied in the body", async () => {
    const world = buildEditWorld();
    const others = world.itens.filter((row) => row.proposal_id !== PROPOSAL_ID);
    expect((await world.PATCH({ revision: 1, organization_id: OTHER_ORG_ID, itens: [{ ...item, id: ITEM_ID, organization_id: OTHER_ORG_ID, proposal_id: OTHER_PROPOSAL_ID }] })).status).toBe(200);
    expect(world.itens.filter((row) => row.proposal_id !== PROPOSAL_ID)).toEqual(others);
    expect(world.inseridos).toEqual([{ ...item, organization_id: ORG_ID, proposal_id: PROPOSAL_ID }]);
    for (const query of world.consultas.filter((q) => q.operacao !== "insert")) {
      expect(query.filtros.get("organization_id")).toBe(ORG_ID);
      expect(query.filtros.get(query.tabela === "crm_proposals" ? "id" : "proposal_id")).toBe(PROPOSAL_ID);
    }
  });

  it("does not change a proposal from another organization", async () => {
    const world = buildEditWorld({ outraOrg: true });
    expect((await world.PATCH({ revision: 1, itens: [] })).status).toBe(409);
    expect(world.propostaAtualizada).toBeNull();
    expect(world.consultas).toHaveLength(1);
  });

  it("allows clearing items without deleting omitted fields", async () => {
    const world = buildEditWorld();
    expect((await world.PATCH({ revision: 1, itens: [] })).status).toBe(200);
    expect(world.propostaAtualizada).toMatchObject({ total_cents: 0, revision: 2, titulo: "Site institucional", condicoes: "Entrada de 50%", valid_until: "2026-10-01" });
    expect(world.itens.filter((row) => row.proposal_id === PROPOSAL_ID)).toEqual([]);
    expect(world.consultas.some((q) => q.operacao === "insert")).toBe(false);
  });

  it.each([{ itens: [] }, { revision: 0, itens: [] }, { revision: 1 }, { revision: 1, itens: [{ ...item, quantidade: 0 }] }, { revision: 1, valid_until: "inválido", itens: [] }])("validates the body before writing: %j", async (body) => {
    const world = buildEditWorld();
    expect((await world.PATCH(body)).status).toBe(422);
    expect(world.consultas).toHaveLength(0);
  });

  it("rejects malformed JSON", async () => {
    const world = buildEditWorld();
    expect((await world.PATCH(null, PROPOSAL_ID, "{")).status).toBe(422);
    expect(world.consultas).toHaveLength(0);
  });

  it("validates the path UUID", async () => {
    const world = buildEditWorld();
    expect((await world.PATCH({ revision: 1, itens: [] }, "inválido")).status).toBe(422);
    expect(world.consultas).toHaveLength(0);
  });

  it("honors support denial before authorization or querying", async () => {
    const world = buildEditWorld();
    mocks.requireSupportWrite.mockResolvedValue(fail("forbidden", "Read only", 403));
    expect((await world.PATCH({ revision: 1, itens: [] })).status).toBe(403);
    expect(mocks.requireRole).not.toHaveBeenCalled();
    expect(world.consultas).toHaveLength(0);
  });

  it("honors role denial without querying", async () => {
    const world = buildEditWorld();
    mocks.requireRole.mockResolvedValue({ ok: false, response: fail("forbidden_role", "Sem permissão", 403) });
    expect((await world.PATCH({ revision: 1, itens: [] })).status).toBe(403);
    expect(world.consultas).toHaveLength(0);
  });

  it.each(["proposta.update", "itens.delete", "itens.insert"] as const)("does not return success or audit when %s fails", async (failure) => {
    const world = buildEditWorld({ falha: failure });
    expect((await world.PATCH({ revision: 1, itens: [item] })).status).toBe(500);
    expect(mocks.audit).not.toHaveBeenCalled();
    if (failure !== "itens.insert") expect(world.inseridos).toHaveLength(0);
    if (failure === "proposta.update") expect(world.propostaAtualizada).toBeNull();
  });

  it("saves the business-day deadline and payment (P1 — nothing in the product wrote these columns)", async () => {
    const world = buildEditWorld();
    const res = await world.PATCH({ revision: 1, prazo_dias_uteis: 30, pagamento: "50% no aceite, 50% na entrega", itens: [item] });
    expect(res.status).toBe(200);
    expect(world.propostaAtualizada).toMatchObject({ prazo_dias_uteis: 30, pagamento: "50% no aceite, 50% na entrega" });
  });

  it("a deadline outside 1..365 is rejected (422)", async () => {
    const world = buildEditWorld();
    expect((await world.PATCH({ revision: 1, prazo_dias_uteis: 0, itens: [item] })).status).toBe(422);
    expect((await world.PATCH({ revision: 1, prazo_dias_uteis: 400, itens: [item] })).status).toBe(422);
    expect(world.propostaAtualizada).toBeNull();
  });

  it("omitting the deadline and payment does not delete them", async () => {
    const world = buildEditWorld();
    await world.PATCH({ revision: 1, itens: [item] });
    expect(world.propostaAtualizada).not.toHaveProperty("pagamento");
  });
});

describe("DELETE /api/v1/proposals/[id]", () => {
  it("discarding a draft marks it cancelled; it is never actually deleted", async () => {
    const world = buildEditWorld({ status: "rascunho" });
    const res = await world.DELETE();
    expect(res.status).toBe(200);
    expect(world.propostaAtualizada).toMatchObject({ status: "cancelada" });
    expect(mocks.audit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: "proposal.discarded", organizationId: ORG_ID, resourceId: PROPOSAL_ID }));
  });

  it("a proposal that is not a draft (e.g. sent) returns 409 and is not discarded", async () => {
    const world = buildEditWorld({ status: "enviada" });
    const res = await world.DELETE();
    expect(res.status).toBe(409);
    expect(world.propostaAtualizada).toBeNull();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("agent role (below manager) returns 403 and does not discard", async () => {
    mocks.requireRole.mockResolvedValue({ ok: false, response: fail("forbidden_role", "Sem permissão", 403) });
    const world = buildEditWorld({ status: "rascunho" });
    const res = await world.DELETE();
    expect(res.status).toBe(403);
    expect(world.propostaAtualizada).toBeNull();
  });

  it("a proposal from another organization returns 404 (via filter 409; never reveal its existence)", async () => {
    const world = buildEditWorld({ status: "rascunho", outraOrg: true });
    const res = await world.DELETE();
    expect(res.status).toBe(409);
    expect(world.propostaAtualizada).toBeNull();
  });

  it("successfully discarding resolves the review notice with forcar: true", async () => {
    const world = buildEditWorld({ status: "rascunho" });
    const res = await world.DELETE();
    expect(res.status).toBe(200);
    expect(mocks.resolverAvisoDeRevisaoSeProntaOuEncerrada).toHaveBeenCalledWith(expect.anything(), ORG_ID, PROPOSAL_ID, { forcar: true });
  });
});

describe("GET /api/v1/proposals/[id]", () => {
  it("returns proposal details and ordered items scoped to the proposal and organization", async () => {
    const world = buildEditWorld();
    const res = await world.GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { id: PROPOSAL_ID, revision: 1, itens: [{ descricao: "Primeiro" }, { descricao: "Segundo" }] } });
    expect(mocks.requireRole).toHaveBeenCalledWith("viewer", expect.objectContaining({ resource: "crm_proposals" }));
    expect(mocks.requireSupportWrite).not.toHaveBeenCalled();
    for (const query of world.consultas) expect(query.filtros.get("organization_id")).toBe(ORG_ID);
  });

  it.each([{ ausente: true }, { outraOrg: true }])("returns 404 without querying items when the proposal is inaccessible: %j", async (opts) => {
    const world = buildEditWorld(opts);
    expect((await world.GET()).status).toBe(404);
    expect(world.consultas).toHaveLength(1);
  });

  it.each(["proposta.select", "itens.select"] as const)("returns 500 on %s instead of disguising failure as absence", async (failure) => {
    const world = buildEditWorld({ falha: failure });
    expect((await world.GET()).status).toBe(500);
  });

  it("validates the path UUID without querying", async () => {
    const world = buildEditWorld();
    expect((await world.GET("inválido")).status).toBe(422);
    expect(world.consultas).toHaveLength(0);
  });

  it("honors authentication denial", async () => {
    const world = buildEditWorld();
    mocks.requireRole.mockResolvedValue({ ok: false, response: fail("unauthenticated", "Sem sessão", 401) });
    expect((await world.GET()).status).toBe(401);
    expect(world.consultas).toHaveLength(0);
  });

  it("a catalog item's price that CHANGED since it was added returns preco_catalogo_atual_cents different from the saved price (N4)", async () => {
    const world = buildEditWorld({
      itensFixos: [
        { ...item, id: "i1", organization_id: ORG_ID, proposal_id: PROPOSAL_ID, product_id: PRODUCT_ID, descricao: "Catalog", position: 1000, preco_unitario_cents: 5000 },
        { ...item, id: "i2", organization_id: ORG_ID, proposal_id: PROPOSAL_ID, product_id: null, descricao: "Manual", position: 2000, preco_unitario_cents: 700 },
      ],
      precosAtuaisDoCatalogo: { [PRODUCT_ID]: 6000 },
    });
    const res = await world.GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    const deCatalogo = body.data.itens.find((i: { product_id: string | null }) => i.product_id !== null);
    expect(deCatalogo.preco_unitario_cents).toBe(5000);
    expect(deCatalogo.preco_catalogo_atual_cents).toBe(6000);
  });

  it("a catalog item whose price has NOT changed returns preco_catalogo_atual_cents equal to the saved price", async () => {
    const world = buildEditWorld({
      itensFixos: [
        { ...item, id: "i1", organization_id: ORG_ID, proposal_id: PROPOSAL_ID, product_id: PRODUCT_ID, descricao: "Catalog", position: 1000, preco_unitario_cents: 5000 },
      ],
      precosAtuaisDoCatalogo: { [PRODUCT_ID]: 5000 },
    });
    const res = await world.GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    const deCatalogo = body.data.itens.find((i: { product_id: string | null }) => i.product_id !== null);
    expect(deCatalogo.preco_catalogo_atual_cents).toBe(deCatalogo.preco_unitario_cents);
  });

  it("a MANUAL item (without product_id) has null preco_catalogo_atual_cents and is never compared (Review Focus 4)", async () => {
    const world = buildEditWorld({
      itensFixos: [
        { ...item, id: "i2", organization_id: ORG_ID, proposal_id: PROPOSAL_ID, product_id: null, descricao: "Manual", position: 1000, preco_unitario_cents: 700 },
      ],
      precosAtuaisDoCatalogo: {},
    });
    const res = await world.GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    const manual = body.data.itens.find((i: { product_id: string | null }) => i.product_id === null);
    expect(manual.preco_catalogo_atual_cents).toBeNull();
  });

  it("a catalog product deleted since then has null preco_catalogo_atual_cents and does not break", async () => {
    const world = buildEditWorld({
      itensFixos: [
        { ...item, id: "i1", organization_id: ORG_ID, proposal_id: PROPOSAL_ID, product_id: PRODUCT_ID, descricao: "Catalog", position: 1000, preco_unitario_cents: 5000 },
      ],
      precosAtuaisDoCatalogo: {},
    });
    const res = await world.GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.itens[0].preco_catalogo_atual_cents).toBeNull();
  });
});
