// app/api/v1/settings/proposal-templates/[slug]/route.test.ts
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

import { DELETE, GET, PATCH } from "./route";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const ROLE_RANK: Record<string, number> = { viewer: 1, agent: 2, manager: 3, admin: 4 };

interface TestWorldOptions {
  papel?: keyof typeof ROLE_RANK;
  copiaAtiva?: Record<string, unknown> | null;
  maiorVersao?: number | null;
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

  let updated: Record<string, unknown> | undefined;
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
    if (chain.ordenou) {
      chain.ordenou = false;
      return { data: opts.maiorVersao == null ? null : { version: opts.maiorVersao }, error: null };
    }
    return { data: opts.copiaAtiva ?? null, error: null };
  };
  chain.update = (payload: Record<string, unknown>) => {
    updated = payload;
    return { eq: () => ({ eq: () => Promise.resolve({ error: null }) }) };
  };

  const admin = { from: vi.fn(() => chain) };
  mocks.createAdminClient.mockReturnValue(admin);

  return { atualizado: () => updated };
}

const ctx = (slug: string) => ({ params: Promise.resolve({ slug }) });
const requestBody = (res: Response) => res.json() as Promise<{ data?: Record<string, unknown>; error?: { message?: string } }>;

const COPY = {
  id: "copia-1",
  slug: "ecommerce",
  name: "E-commerce nosso",
  description: null,
  version: 1,
  sections: [{ id: "summary", title: "Summary", body: "Texto.", required: true, conditional: false }],
  section_order: ["summary"],
};

function validPatch() {
  return new Request("http://x", {
    method: "PATCH",
    body: JSON.stringify({
      nome: "E-commerce nosso  ",
      descricao: null,
      sections: [{ id: "summary", title: "Summary", body: "Texto novo.", required: true, conditional: false }],
      section_order: ["summary"],
    }),
  });
}

describe("GET /api/v1/settings/proposal-templates/[slug]", () => {
  beforeEach(() => vi.clearAllMocks());

  it("platform slug with no copy → platform origin and the sections from code", async () => {
    setUpTestWorld({ papel: "viewer", copiaAtiva: null });
    const res = await GET(new Request("http://x") as never, ctx("ecommerce"));
    expect(res.status).toBe(200);
    expect(await requestBody(res)).toMatchObject({ data: { origem: "plataforma" } });
  });

  it("unknown slug → 404", async () => {
    setUpTestWorld({ papel: "viewer", copiaAtiva: null });
    const res = await GET(new Request("http://x") as never, ctx("nao_existe"));
    expect(res.status).toBe(404);
  });
});

describe("PATCH /api/v1/settings/proposal-templates/[slug]", () => {
  beforeEach(() => vi.clearAllMocks());

  it("no active copy → 409", async () => {
    const testWorld = setUpTestWorld({ copiaAtiva: null });
    const res = await PATCH(validPatch() as never, ctx("ecommerce"));
    expect(res.status).toBe(409);
    expect(testWorld.atualizado()).toBeUndefined();
  });

  it("valid input → update with version = max + 1 and trimmed name", async () => {
    const testWorld = setUpTestWorld({ copiaAtiva: COPY, maiorVersao: 4 });
    const res = await PATCH(validPatch() as never, ctx("ecommerce"));
    expect(res.status).toBe(200);
    expect(testWorld.atualizado()).toMatchObject({ version: 5, name: "E-commerce nosso" });
  });

  it("an unclosed {{ → 422 and no update", async () => {
    const testWorld = setUpTestWorld({ copiaAtiva: COPY });
    const req = new Request("http://x", {
      method: "PATCH",
      body: JSON.stringify({
        nome: "E-commerce nosso",
        descricao: null,
        sections: [{ id: "summary", title: "Summary", body: "Texto {{project.name", required: true, conditional: false }],
        section_order: ["summary"],
      }),
    });
    const res = await PATCH(req as never, ctx("ecommerce"));
    expect(res.status).toBe(422);
    expect(testWorld.atualizado()).toBeUndefined();
  });

  it("as agent → 403", async () => {
    setUpTestWorld({ papel: "agent", copiaAtiva: COPY });
    const res = await PATCH(validPatch() as never, ctx("ecommerce"));
    expect(res.status).toBe(403);
  });
});

describe("DELETE /api/v1/settings/proposal-templates/[slug]", () => {
  beforeEach(() => vi.clearAllMocks());

  it("as agent → 403", async () => {
    setUpTestWorld({ papel: "agent", copiaAtiva: COPY });
    const res = await DELETE(new Request("http://x") as never, ctx("ecommerce"));
    expect(res.status).toBe(403);
  });

  it("deactivates the copy with is_active: false", async () => {
    const testWorld = setUpTestWorld({ copiaAtiva: COPY });
    const res = await DELETE(new Request("http://x") as never, ctx("ecommerce"));
    expect(res.status).toBe(200);
    expect(testWorld.atualizado()).toMatchObject({ is_active: false });
  });
});
