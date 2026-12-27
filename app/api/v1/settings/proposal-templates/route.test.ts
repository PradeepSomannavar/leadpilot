// app/api/v1/settings/proposal-templates/route.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mocks: Record<string, any> = vi.hoisted(() => ({
  requireRole: vi.fn(),
  requireSupportWrite: vi.fn(),
  createAdminClient: vi.fn(),
  audit: vi.fn(),
  traduzir: vi.fn((txt: string) => txt),
}));

vi.mock("@/lib/proposals/entry-point", () => ({ ifProposalsDisabled: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: mocks.requireSupportWrite }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/i18n/dicionario", () => ({ translate: mocks.traduzir }));

import { GET, POST } from "./route";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const ROLE_RANK: Record<string, number> = { viewer: 1, agent: 2, manager: 3, admin: 4 };

interface TestWorldOptions {
  papel?: keyof typeof ROLE_RANK;
  /** Active rows returned to the list (await the chain directly). */
  ativas?: Array<Record<string, unknown>>;
  /** Active copy returned to `.maybeSingle()` without `order`. */
  copiaAtiva?: Record<string, unknown> | null;
  /** Highest version returned to `.maybeSingle()` with `order`. */
  maiorVersao?: number | null;
  /** Settings returned by reading organizations (merge of modelos_ocultos). */
  settings?: unknown;
}

function setUpTestWorld(opts: TestWorldOptions = {}) {
  const role = opts.papel ?? "manager";
  const rank = ROLE_RANK[role] ?? 0;
  mocks.requireRole.mockImplementation(async (minRole: keyof typeof ROLE_RANK) => {
    const minRank = ROLE_RANK[minRole] ?? 0;
    return rank < minRank
      ? { ok: false, response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), { status: 403 }) }
      : { ok: true, user: { id: "u1", idioma: "pt-BR" }, org: { orgId: ORG_ID } };
  });
  mocks.requireSupportWrite.mockResolvedValue(null);

  let inserted: Record<string, unknown> | undefined;
  let updated: Record<string, unknown> | undefined;
  let table = "";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chain: any = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.order = () => {
    chain.ordenou = true;
    return chain;
  };
  chain.limit = () => chain;
  chain.maybeSingle = async () => {
    if (table === "organizations") {
      return { data: opts.settings === undefined ? null : { settings: opts.settings }, error: null };
    }
    if (chain.ordenou) {
      chain.ordenou = false;
      return { data: opts.maiorVersao == null ? null : { version: opts.maiorVersao }, error: null };
    }
    return { data: opts.copiaAtiva ?? null, error: null };
  };
  chain.insert = (row: Record<string, unknown>) => {
    inserted = row;
    return Promise.resolve({ error: null });
  };
  chain.update = (row: Record<string, unknown>) => {
    updated = row;
    return chain;
  };
  chain.then = (resolve: (r: unknown) => unknown) =>
    Promise.resolve({ data: opts.ativas ?? [], error: null }).then(resolve);

  const admin = { from: vi.fn((displayName: string) => {
    table = displayName;
    return chain;
  }) };
  mocks.createAdminClient.mockReturnValue(admin);

  return { capturado: () => inserted, atualizado: () => updated };
}

const requestBody = (res: Response) => res.json() as Promise<{ data?: unknown; error?: { code?: string; message?: string } }>;

describe("GET /api/v1/settings/proposal-templates", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns 8 items as viewer when the database has no copy", async () => {
    setUpTestWorld({ papel: "viewer" });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(((await requestBody(res)).data as unknown[])).toHaveLength(8);
  });
});

describe("POST /api/v1/settings/proposal-templates", () => {
  beforeEach(() => vi.clearAllMocks());

  function post(payload: unknown) {
    return new Request("http://x", { method: "POST", body: JSON.stringify(payload) });
  }

  it("customizing as agent → 403 and no insert", async () => {
    const testWorld = setUpTestWorld({ papel: "agent" });
    const res = await POST(post({ acao: "personalizar", base_slug: "ecommerce" }) as never);
    expect(res.status).toBe(403);
    expect(testWorld.capturado()).toBeUndefined();
  });

  it("customizing a non-platform slug → 404", async () => {
    const testWorld = setUpTestWorld();
    const res = await POST(post({ acao: "personalizar", base_slug: "imobiliaria" }) as never);
    expect(res.status).toBe(404);
    expect(testWorld.capturado()).toBeUndefined();
  });

  it("customizing an already customized template → 409 and no insert", async () => {
    const testWorld = setUpTestWorld({ copiaAtiva: { id: "c1" } });
    const res = await POST(post({ acao: "personalizar", base_slug: "ecommerce" }) as never);
    expect(res.status).toBe(409);
    expect(testWorld.capturado()).toBeUndefined();
  });

  it("customizing after a deactivated copy at version 2 → inserts version 3", async () => {
    const testWorld = setUpTestWorld({ copiaAtiva: null, maiorVersao: 2 });
    const res = await POST(post({ acao: "personalizar", base_slug: "ecommerce" }) as never);
    expect(res.status).toBe(200);
    expect(testWorld.capturado()).toMatchObject({ slug: "ecommerce", version: 3 });
  });

  it("new template with a name → insert with the company slug, a null base, and the initial section", async () => {
    const testWorld = setUpTestWorld();
    const res = await POST(post({ acao: "novo", nome: "Locação por Temporada" }) as never);
    expect(res.status).toBe(200);
    expect(((await requestBody(res)).data as { slug: string }).slug).toBe("empresa_locacao_por_temporada");
    expect(testWorld.capturado()).toMatchObject({
      slug: "empresa_locacao_por_temporada",
      base_slug: null,
      nome: "Locação por Temporada",
    });
    expect((testWorld.capturado()?.sections as unknown[])).toHaveLength(1);
  });

  it("new template with invalid sections (duplicate id) → 422 with details.erros and no insert", async () => {
    const testWorld = setUpTestWorld();
    const section = (id: string) => ({ id, title: `T ${id}`, body: "Texto.", required: true, conditional: false });
    const res = await POST(
      post({ acao: "novo", nome: "Locação", sections: [section("a"), section("a")], section_order: ["a", "a"] }) as never,
    );
    expect(res.status).toBe(422);
    const json = await requestBody(res);
    expect(JSON.stringify(json)).toContain("erros");
    expect(testWorld.capturado()).toBeUndefined();
  });

  it("hiding as agent → 403 and no update", async () => {
    const testWorld = setUpTestWorld({ papel: "agent" });
    const res = await POST(post({ acao: "ocultar", slug: "ecommerce" }) as never);
    expect(res.status).toBe(403);
    expect(testWorld.atualizado()).toBeUndefined();
  });

  it("hiding a slug outside the catalog → 422 and no update", async () => {
    const testWorld = setUpTestWorld();
    const res = await POST(post({ acao: "ocultar", slug: "empresa_locacao" }) as never);
    expect(res.status).toBe(422);
    expect(testWorld.atualizado()).toBeUndefined();
  });

  it("hiding merges without deleting enabled or other settings keys", async () => {
    const testWorld = setUpTestWorld({
      settings: {
        outra_chave: 1,
        proposals: { enabled: true, default_valid_days: 15, modelos_ocultos: ["ecommerce"] },
      },
    });
    const res = await POST(post({ acao: "ocultar", slug: "site_institucional" }) as never);
    expect(res.status).toBe(200);
    expect(testWorld.atualizado()).toEqual({
      settings: {
        outra_chave: 1,
        proposals: {
          enabled: true,
          default_valid_days: 15,
          modelos_ocultos: ["ecommerce", "site_institucional"],
        },
      },
    });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "proposal_template.hidden" }));
  });

  it("hiding an already hidden slug does not duplicate it", async () => {
    const testWorld = setUpTestWorld({ settings: { proposals: { modelos_ocultos: ["ecommerce"] } } });
    const res = await POST(post({ acao: "ocultar", slug: "ecommerce" }) as never);
    expect(res.status).toBe(200);
    expect((testWorld.atualizado()?.settings as { proposals: { modelos_ocultos: string[] } }).proposals.modelos_ocultos).toEqual([
      "ecommerce",
    ]);
  });

  it("showing removes just that slug and audits proposal_template.shown", async () => {
    const testWorld = setUpTestWorld({ settings: { proposals: { enabled: true, modelos_ocultos: ["ecommerce", "automacao"] } } });
    const res = await POST(post({ acao: "mostrar", slug: "ecommerce" }) as never);
    expect(res.status).toBe(200);
    expect((testWorld.atualizado()?.settings as { proposals: { modelos_ocultos: string[] } }).proposals.modelos_ocultos).toEqual([
      "automacao",
    ]);
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "proposal_template.shown" }));
  });
});
