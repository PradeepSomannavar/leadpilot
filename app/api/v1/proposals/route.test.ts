import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { ifProposalsDisabled } from "@/lib/proposals/entry-point";

vi.mock("@/lib/proposals/entry-point", () => ({ ifProposalsDisabled: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
// Isolate the handler from the support gate (its authorization is tested in
// lib/impersonate/support.test.ts); these tests do not exercise impersonation.
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const LEAD_ID = "44444444-4444-4444-8444-444444444444";
const CONTACT_ID = "55555555-5555-4555-8555-555555555555";
const PRODUCT_ID = "66666666-6666-4666-8666-666666666666";
const PRODUCT_FROM_OTHER_ORG = "77777777-7777-4777-8777-777777777777";
const EXISTING_DRAFT_ID = "88888888-8888-4888-8888-888888888888";

const ROLE_RANK: Record<string, number> = { viewer: 1, agent: 2, ai_operator: 3, manager: 4, admin: 5 };

function request(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/proposals", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

interface ProposalWorldOptions {
  /** Simulates a lead from ANOTHER organization; the organization-scoped query
   * does not find it, just as in the real Postgres database. */
  leadPertenceAOutraOrg?: boolean;
  papel?: keyof typeof ROLE_RANK;
  /** Price returned by the catalog_products mock; null means the product does
   * not resolve (another organization, deleted, or inactive). Default: 3000. */
  precoDoCatalogo?: number | null;
  /** Currency returned by the catalog_products mock (D11). Default: "BRL". */
  moedaDoCatalogo?: string;
  /** When true, the draft pre-check finds an open draft. */
  rascunhoJaExiste?: boolean;
  /** Overrides organizations.settings.proposals.default_conditions. */
  condicoesPadrao?: string | null;
  /** Forces the crm_proposal_items INSERT to fail (C3 review, I2). */
  itensFalham?: boolean;
  /** The crm_proposals INSERT collides with the unique draft index (race, C3 review, I4). */
  insercaoColide23505?: boolean;
  /** Time zone read from organizations.timezone (D8). Default: null (uses the fallback). */
  fusoDaOrganizacao?: string | null;
  /** Currency read from organizations.currency (D11). Default: "BRL". */
  moedaDaOrganizacao?: string;
}

function buildProposalWorld(opts: ProposalWorldOptions = {}) {
  const role = opts.papel ?? "agent";
  const createdProposals: Record<string, unknown>[] = [];
  const createdItems: Record<string, unknown>[] = [];
  const deletedProposals: string[] = [];

  vi.mocked(requireRole).mockImplementation(async (min: string) => {
    const rank = ROLE_RANK[role] ?? 0;
    if (rank < (ROLE_RANK[min] ?? 0)) {
      return {
        ok: false,
        response: new Response(JSON.stringify({ error: { code: "forbidden_role", message: "sem papel" } }), {
          status: 403,
        }),
      } as never;
    }
    return {
      ok: true,
      user: { id: USER_ID, idioma: "pt-BR" },
      org: { orgId: ORG_ID },
    } as never;
  });

  const supabase = {
    from: (table: string) => {
      if (table === "crm_leads") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: opts.leadPertenceAOutraOrg ? null : { id: LEAD_ID, contact_id: CONTACT_ID },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === "crm_proposals") {
        return {
          insert: (row: Record<string, unknown>) => ({
            select: () => ({
              single: async () => {
                if (opts.insercaoColide23505) return { data: null, error: { code: "23505", message: "colisao" } };
                const id = `proposta-${createdProposals.length + 1}`;
                // The route never writes numero/ano; they become NULL because
                // the columns are omitted, just as in Postgres.
                createdProposals.push({ numero: null, ano: null, ...row, id });
                return { data: { id }, error: null };
              },
            }),
          }),
          select: () => {
            const filters: Record<string, unknown> = {};
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const chain: any = {
              eq(field: string, value: unknown) {
                filters[field] = value;
                return chain;
              },
              order() {
                return chain;
              },
              limit() {
                return chain;
              },
              // Unique-draft pre-check (§5.3): select→eq→eq→eq→maybeSingle.
              async maybeSingle() {
                if (filters.status === "rascunho" && filters.lead_id) {
                  return opts.rascunhoJaExiste
                    ? { data: { id: EXISTING_DRAFT_ID }, error: null }
                    : { data: null, error: null };
                }
                const achadas = createdProposals.filter((p) =>
                  Object.entries(filters).every(([c, v]) => c === "organization_id" || p[c] === v),
                );
                return { data: achadas[0] ?? null, error: null };
              },
              then(resolve: (r: { data: unknown[]; error: null }) => void) {
                resolve({
                  data: createdProposals.filter((p) =>
                    Object.entries(filters).every(([c, v]) => c === "organization_id" || p[c] === v),
                  ),
                  error: null,
                });
              },
            };
            return chain;
          },
        };
      }
      if (table === "catalog_products") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => {
                    const price = opts.precoDoCatalogo === undefined ? 3000 : opts.precoDoCatalogo;
                    return price === null
                      ? { data: null, error: null }
                      : { data: { preco_cents: price, moeda: opts.moedaDoCatalogo ?? "BRL" }, error: null };
                  },
                }),
              }),
            }),
          }),
        };
      }
      if (table === "crm_proposal_items") {
        return {
          insert: async (rows: Record<string, unknown>[]) => {
            if (opts.itensFalham) return { error: { message: "boom" } };
            createdItems.push(...rows);
            return { error: null };
          },
        };
      }
      if (table === "crm_lead_activities") {
        return { insert: async () => ({ error: null }) };
      }
      if (table === "organizations") {
        return {
          select: () => ({
            eq: () => ({
              single: async () => ({
                data: {
                  settings: {
                    proposals: {
                      enabled: false,
                      default_valid_days: 15,
                      default_conditions: opts.condicoesPadrao ?? null,
                    },
                  },
                },
                error: null,
              }),
              // D8 — `fusoDaOrganizacao` reads `timezone` with `maybeSingle`.
              // D11 — `moedaDaOrganizacao` reads `currency` with `maybeSingle`.
              maybeSingle: async () => ({
                data: { timezone: opts.fusoDaOrganizacao ?? null, currency: opts.moedaDaOrganizacao ?? "BRL" },
                error: null,
              }),
            }),
          }),
        };
      }
      throw new Error(`tabela não mockada neste teste: ${table}`);
    },
  };
  vi.mocked(createClient).mockResolvedValue(supabase as never);
  vi.mocked(createAdminClient).mockReturnValue({
    from: (table: string) => {
      if (table !== "crm_proposals") throw new Error(`admin: tabela inesperada ${table}`);
      return {
        delete: () => ({
          eq: () => ({
            eq: async (_field: string, id: string) => {
              deletedProposals.push(id);
              return { error: null };
            },
          }),
        }),
      };
    },
  } as never);

  return {
    leadId: LEAD_ID,
    propostasCriadas: createdProposals,
    itensCriados: createdItems,
    propostasExcluidas: deletedProposals,
    async POST(requestBody: unknown) {
      const { POST } = await import("./route");
      const res = await POST(request(requestBody));
      const body = await res.clone().json();
      return { status: res.status, body };
    },
    async GET(query = "") {
      const { GET } = await import("./route");
      const res = await GET(new NextRequest(`http://localhost/api/v1/proposals${query}`));
      const body = await res.clone().json();
      return { status: res.status, body };
    },
  };
}

describe("POST /api/v1/proposals", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("creates a draft with null numero/ano and a calculated total", async () => {
    const world = buildProposalWorld();
    const res = await world.POST({
      lead_id: world.leadId,
      titulo: "Site institucional",
      itens: [
        { product_id: null, descricao: "Website", quantidade: 1, preco_unitario_cents: 800000, desconto_cents: 0, position: 1000 },
      ],
    });
    expect(res.status).toBe(201);
    const created = world.propostasCriadas.at(-1);
    expect(created?.status).toBe("rascunho");
    expect(created?.numero).toBeNull();
    expect(created?.total_cents).toBe(800000);
  });

  it.each([
    ["2026-06-16T23:30:00Z", "2026-07-02"],
    ["2026-03-14T23:30:00Z", "2026-03-29"],
    ["2026-10-11T00:30:00+01:00", "2026-10-26"],
  ])("omitted valid_until: adds 15 days in the organization's calendar from %s (D8)", async (iso, expected) => {
    // Lisbon is already on the next day in the first case; in the other two,
    // the deadline crosses a daylight-saving-time change.
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(iso));
      const world = buildProposalWorld({ fusoDaOrganizacao: "Europe/Lisbon" });
      const res = await world.POST({
        lead_id: world.leadId,
        titulo: "x",
        itens: [
          { product_id: null, descricao: "Website", quantidade: 1, preco_unitario_cents: 800000, desconto_cents: 0, position: 1000 },
        ],
      });
      expect(res.status).toBe(201);
      const created = world.propostasCriadas.at(-1);
      expect(created?.valid_until).toBe(expected);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a lead from ANOTHER organization (422/404, never a silent 500)", async () => {
    const world = buildProposalWorld({ leadPertenceAOutraOrg: true });
    const res = await world.POST({ lead_id: world.leadId, titulo: "x", itens: [] });
    expect([404, 422]).toContain(res.status);
    expect(world.propostasCriadas).toHaveLength(0);
  });

  it("the viewer role cannot create (403)", async () => {
    const world = buildProposalWorld({ papel: "viewer" });
    const res = await world.POST({ lead_id: world.leadId, titulo: "x", itens: [] });
    expect(res.status).toBe(403);
  });

  it("for an item with product_id, uses the catalog price and IGNORES the body price (C3/D5)", async () => {
    const world = buildProposalWorld({ precoDoCatalogo: 3000 });
    const res = await world.POST({
      lead_id: world.leadId, titulo: "Com catálogo",
      itens: [{ product_id: PRODUCT_ID, descricao: "Ignorado", quantidade: 1, preco_unitario_cents: 999999, desconto_cents: 0, position: 1000 }],
    });
    expect(res.status).toBe(201);
    // The total must use the CATALOG price (3000), not the supplied price (999999).
    expect(world.propostasCriadas.at(-1)).toMatchObject({ total_cents: 3000, pricing_status: "catalog" });
    expect(world.itensCriados.at(-1)).toMatchObject({ preco_unitario_cents: 3000 });
  });

  it("a product_id absent from the organization returns 422 and writes nothing", async () => {
    const world = buildProposalWorld({ precoDoCatalogo: null });
    const res = await world.POST({
      lead_id: world.leadId, titulo: "Produto inexistente",
      itens: [{ product_id: PRODUCT_FROM_OTHER_ORG, descricao: "x", quantidade: 1, preco_unitario_cents: 100, desconto_cents: 0, position: 1000 }],
    });
    expect(res.status).toBe(422);
    expect(world.propostasCriadas).toHaveLength(0);
    expect(world.itensCriados).toHaveLength(0);
  });

  it("an item without product_id or price creates an 'to be determined' draft (pricing_status missing)", async () => {
    const world = buildProposalWorld();
    const res = await world.POST({
      lead_id: world.leadId, titulo: "To be defined",
      itens: [{ product_id: null, descricao: "x", quantidade: 1, preco_unitario_cents: null, desconto_cents: 0, position: 1000 }],
    });
    expect(res.status).toBe(201);
    expect(world.propostasCriadas.at(-1)).toMatchObject({ pricing_status: "missing", total_cents: 0 });
  });

  it("when condicoes is omitted from the body, uses the organization's default_conditions (D7)", async () => {
    const world = buildProposalWorld({ condicoesPadrao: "Válido por 15 dias corridos." });
    const res = await world.POST({ lead_id: world.leadId, titulo: "Sem condições no body", itens: [] });
    expect(res.status).toBe(201);
    expect(world.propostasCriadas.at(-1)).toMatchObject({ condicoes: "Válido por 15 dias corridos." });
  });

  it("an existing open draft returns 409 with its ID and does not create a duplicate", async () => {
    const world = buildProposalWorld({ rascunhoJaExiste: true });
    const res = await world.POST({ lead_id: world.leadId, titulo: "Duplicado", itens: [] });
    expect(res.status).toBe(409);
    expect(res.body.error.details?.rascunho_aberto_id).toBe(EXISTING_DRAFT_ID);
    expect(world.propostasCriadas).toHaveLength(0);
  });

  it("race: near-simultaneous clicks bypass the pre-check, but the INSERT unique index (23505) returns 409, not 500 (C3 review, I4)", async () => {
    const world = buildProposalWorld({ insercaoColide23505: true });
    const res = await world.POST({ lead_id: world.leadId, titulo: "x", itens: [] });
    expect(res.status).toBe(409);
    expect(world.propostasCriadas).toHaveLength(0);
  });

  it("saves the ORGANIZATION CURRENCY on the proposal instead of always using BRL (D11)", async () => {
    const world = buildProposalWorld({ moedaDaOrganizacao: "USD" });
    const res = await world.POST({ lead_id: world.leadId, titulo: "x", itens: [] });
    expect(res.status).toBe(201);
    expect(world.propostasCriadas.at(-1)).toMatchObject({ moeda: "USD" });
  });

  it("a catalog item in a different currency from the organization returns 422 and writes nothing", async () => {
    const world = buildProposalWorld({ moedaDaOrganizacao: "BRL", moedaDoCatalogo: "USD", precoDoCatalogo: 3000 });
    const res = await world.POST({
      lead_id: world.leadId, titulo: "x",
      itens: [{ product_id: PRODUCT_ID, descricao: "x", quantidade: 1, preco_unitario_cents: 100, desconto_cents: 0, position: 1000 }],
    });
    expect(res.status).toBe(422);
    expect(world.propostasCriadas).toHaveLength(0);
    expect(world.itensCriados).toHaveLength(0);
  });

  it("if saving items fails, DELETES the new proposal instead of leaving an empty draft that blocks the deal (C3 review, I2)", async () => {
    const world = buildProposalWorld({ itensFalham: true });
    const res = await world.POST({
      lead_id: world.leadId,
      titulo: "x",
      itens: [{ product_id: null, descricao: "x", quantidade: 1, preco_unitario_cents: 100, desconto_cents: 0, position: 1000 }],
    });
    expect(res.status).toBe(500);
    expect(world.propostasExcluidas).toEqual([world.propostasCriadas.at(-1)?.id]);
  });
});

describe("GET /api/v1/proposals", () => {
  it("lists only proposals from the active organization", async () => {
    const world = buildProposalWorld();
    const res = await world.GET();
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
  });

  it("filters by lead_id when supplied (D10 — deal deletion UI)", async () => {
    const world = buildProposalWorld();
    await world.POST({
      lead_id: world.leadId, titulo: "do lead", itens: [
        { product_id: null, descricao: "x", quantidade: 1, preco_unitario_cents: 100, desconto_cents: 0, position: 1000 },
      ],
    });
    const res = await world.GET(`?lead_id=${world.leadId}`);
    expect(res.status).toBe(200);
    expect(res.body.data.every((p: { lead_id: string }) => p.lead_id === world.leadId)).toBe(true);

    const withoutFilter = await world.GET(`?lead_id=algum-outro-id-que-nao-existe`);
    expect(withoutFilter.body.data).toEqual([]);
  });
});

describe("GET /api/v1/proposals — capability disabled", () => {
  it("an organization with proposals disabled receives 404 and no list", async () => {
    const world = buildProposalWorld();
    vi.mocked(ifProposalsDisabled).mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: "not_found", message: "Not found." } }), {
        status: 404,
      }) as never,
    );
    const res = await world.GET();
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ error: { code: "not_found" } });
  });
});
