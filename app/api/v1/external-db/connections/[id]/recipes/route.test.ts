import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  role: vi.fn(),
  support: vi.fn(),
  audit: vi.fn(),
  admin: vi.fn(),
  modulo: vi.fn(),
  rate: vi.fn(),
  receitas: vi.fn(),
  receitaDe: vi.fn(),
  validarFixos: vi.fn(),
  moduloDesligado: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: deps.admin,
}));
vi.mock("@/lib/installation/modulos", () => ({
  isModuleEnabled: deps.modulo,
}));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: deps.rate,
}));
vi.mock("@/lib/external-db/receitas/instancias", async (importOriginal) => {
  const actual = await importOriginal() as typeof import("@/lib/external-db/receitas/instancias");
  return {
    readRecipesFromDatabase: deps.receitas,
    validateRecipeFixedParams: deps.validarFixos,
    updateRecipesSchema: actual.updateRecipesSchema,
    InvalidFixedParamsError: actual.InvalidFixedParamsError,
  };
});
vi.mock("@/lib/external-db/receitas/registro", async (importOriginal) => {
  const actual = await importOriginal() as typeof import("@/lib/external-db/receitas/registro");
  return {
    ...actual,
    receitaDe: deps.receitaDe,
  };
});
vi.mock("../../../_falha", () => ({
  ifModuleDisabled: deps.moduloDesligado,
}));

import { GET, PUT } from "./route";
import { InvalidFixedParamsError } from "@/lib/external-db/receitas/instancias";
import type { receitaDe } from "@/lib/external-db/receitas/registro";

const ORG = "11111111-1111-4111-8111-111111111111";
const ID = "22222222-2222-4222-8222-222222222222";

const INSTANCIA = {
  id: "33333333-3333-4333-8333-333333333333",
  receita: "woocommerce-produtos",
  rotulo: "Produtos da loja",
  descricao: "Produtos publicados do WooCommerce",
  fixos: { prefixo: "wp_" },
  ativa: true,
};

function database(response: { data: unknown; error?: unknown }) {
  const seen: { payload?: Record<string, unknown>; select?: string; eq: Array<[string, unknown]> } = {
    eq: [],
  };
  const chain: Record<string, unknown> = {};
  chain.update = (payload: Record<string, unknown>) => ((seen.payload = payload), chain);
  chain.select = (cols: string) => ((seen.select = cols), chain);
  chain.eq = (c: string, v: unknown) => (seen.eq.push([c, v]), chain);
  chain.maybeSingle = async () => ({ data: response.data, error: response.error ?? null });
  return { visto: seen, client: { from: () => chain } };
}

function put(body: unknown) {
  return new NextRequest(`http://localhost/api/v1/external-db/connections/${ID}/recipes`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
const ctx = { params: Promise.resolve({ id: ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  deps.modulo.mockResolvedValue(true);
  deps.moduloDesligado.mockResolvedValue(null);
  deps.support.mockResolvedValue(null);
  deps.rate.mockResolvedValue({ allowed: true });
  deps.role.mockResolvedValue({
    ok: true,
    user: { id: "u-1", idioma: "pt-BR" },
    org: { orgId: ORG, role: "admin" },
  });
  deps.receitas.mockReturnValue({ ok: true, instancias: [INSTANCIA] });
  deps.receitaDe.mockReturnValue({
    id: "woocommerce-produtos",
    motores: ["mysql"],
  } as unknown as ReturnType<typeof receitaDe>);
  deps.validarFixos.mockImplementation(() => undefined);
});

describe("GET /connections/:id/recipes", () => {
  it("reads with the session's organization_id and returns the recipes", async () => {
    const { visto: seen, client } = database({ data: { receitas: [INSTANCIA] } });
    deps.admin.mockReturnValue(client);
    deps.role.mockResolvedValue({
      ok: true,
      user: { id: "u-1", idioma: "pt-BR" },
      org: { orgId: ORG, role: "viewer" },
    });

    const res = await GET(new NextRequest("http://localhost/x"), ctx);

    expect(res.status).toBe(200);
    expect(seen.eq[0]).toEqual(["organization_id", ORG]);
    expect(seen.eq[1]).toEqual(["id", ID]);
    const body = (await res.json()) as { data: { receitas: unknown[] } };
    expect(body.data.receitas).toEqual([INSTANCIA]);
  });

  it("connection from ANOTHER organization: 404 and no recipes", async () => {
    const { client } = database({ data: null });
    deps.admin.mockReturnValue(client);

    const res = await GET(new NextRequest("http://localhost/x"), ctx);

    expect(res.status).toBe(404);
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("module off: seModuloDesligado's response", async () => {
    deps.moduloDesligado.mockResolvedValue(new Response(null, { status: 404 }));

    const res = await GET(new NextRequest("http://localhost/x"), ctx);

    expect(res.status).toBe(404);
    expect(deps.admin).not.toHaveBeenCalled();
  });

  it("role below viewer: 403", async () => {
    deps.role.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });

    const res = await GET(new NextRequest("http://localhost/x"), ctx);

    expect(res.status).toBe(403);
    expect(deps.admin).not.toHaveBeenCalled();
  });

  it("invalid recipes in the database: receitas [] (fail closed)", async () => {
    const { client } = database({ data: { receitas: "lixo" } });
    deps.admin.mockReturnValue(client);
    deps.receitas.mockReturnValue({ ok: false });

    const res = await GET(new NextRequest("http://localhost/x"), ctx);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { receitas: unknown[] } };
    expect(body.data.receitas).toEqual([]);
  });
});

describe("PUT /connections/:id/recipes", () => {
  it("read-only support session: refuses BEFORE any read", async () => {
    deps.support.mockResolvedValue(new Response(null, { status: 403 }));
    const { visto: seen, client } = database({ data: { receitas: [] } });
    deps.admin.mockReturnValue(client);

    const res = await PUT(put({ receitas: [INSTANCIA] }), ctx);

    expect(res.status).toBe(403);
    expect(seen.select).toBeUndefined();
    expect(deps.role).not.toHaveBeenCalled();
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("non-admin: 403", async () => {
    deps.role.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });

    const res = await PUT(put({ receitas: [INSTANCIA] }), ctx);

    expect(res.status).toBe(403);
    expect(deps.support).toHaveBeenCalled();
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("invalid body (Zod): 422", async () => {
    const res = await PUT(put({ receitas: "lixo" }), ctx);

    expect(res.status).toBe(422);
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("301-character description: 422 with details.fieldErrors.descricao in Portuguese", async () => {
    const inst301 = { ...INSTANCIA, descricao: "a".repeat(301) };
    const res = await PUT(put({ receitas: [inst301] }), ctx);

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { details: { fieldErrors: Record<string, string[]> } } };
    expect(body.error.details.fieldErrors.descricao?.[0]).toBe("can have at most 300 characters");
    expect(deps.audit).not.toHaveBeenCalled();
    expect(deps.admin.mock.calls).toHaveLength(0);
  });

  it("invalid fixed parameters (validarFixosDaReceita throws): 422 validation_failed", async () => {
    deps.validarFixos.mockImplementation(() => {
      throw new Error("fixos_invalidos:woocommerce-produtos: prefixo deve ser string");
    });

    const res = await PUT(put({ receitas: [INSTANCIA] }), ctx);

    expect(res.status).toBe(422);
    const text = JSON.stringify(await res.json());
    expect(text).toContain("validation_failed");
    expect(deps.audit).not.toHaveBeenCalled();
    expect(deps.admin.mock.calls).toHaveLength(0);
  });

  it("invalid fixed parameters: the 422 carries the field PATH in details.fieldErrors", async () => {
    deps.validarFixos.mockImplementation(() => {
      throw new InvalidFixedParamsError("wordpress-conteudo", {
        "esconder.meta_key": [
          "Use only letters, numbers, underscores and hyphens in the field name.",
        ],
      });
    });

    const res = await PUT(put({ receitas: [INSTANCIA] }), ctx);

    expect(res.status).toBe(422);
    const body = (await res.json()) as {
      error: { details: { fieldErrors: Record<string, string[]> } };
    };
    expect(body.error.details.fieldErrors["esconder.meta_key"]?.[0]).toContain(
      "field name",
    );
    expect(deps.audit).not.toHaveBeenCalled();
    expect(deps.admin.mock.calls).toHaveLength(0);
  });

  it("the organization comes from the session (organization_id in the body is ignored)", async () => {
    const { visto: seen, client } = database({
      data: { receitas: [INSTANCIA], db_type: "mysql" },
    });
    deps.admin.mockReturnValue(client);

    const res = await PUT(put({ receitas: [INSTANCIA] }), ctx);

    expect(res.status).toBe(200);
    expect(seen.eq[0]).toEqual(["organization_id", ORG]);
    expect(seen.eq[1]).toEqual(["id", ID]);
  });

  it("Postgres connection with a MySQL-only recipe: 422 incompatible_recipe_engine", async () => {
    const { visto: seen, client } = database({ data: { receitas: [], db_type: "postgres" } });
    deps.admin.mockReturnValue(client);
    deps.role.mockResolvedValue({
      ok: true,
      user: { id: "u-1", idioma: "pt-BR" },
      org: { orgId: ORG, role: "admin" },
    });
    // connection with db_type "postgres" (not mysql), recipe only accepts mysql
    deps.receitaDe.mockReturnValue({
      id: "woocommerce-produtos",
      motores: ["mysql"],
    } as unknown as ReturnType<typeof receitaDe>);

    const res = await PUT(put({ receitas: [INSTANCIA] }), ctx);

    expect(res.status).toBe(422);
    const text = JSON.stringify(await res.json());
    expect(text).toContain("receita_incompativel_com_o_motor");
    expect(seen.payload).toBeUndefined();
  });

  it("success: saves recipes and audits only COUNTS (never the fixed parameters)", async () => {
    const { visto: seen, client } = database({
      data: { receitas: [INSTANCIA], db_type: "mysql" },
    });
    deps.admin.mockReturnValue(client);

    const res = await PUT(put({ receitas: [INSTANCIA] }), ctx);

    expect(res.status).toBe(200);
    expect(seen.payload).toEqual({ receitas: [INSTANCIA] });
    expect(deps.audit).toHaveBeenCalledOnce();
    const event = deps.audit.mock.calls[0]![0] as {
      action: string;
      metadata: Record<string, unknown>;
    };
    expect(event.action).toBe("external_db_recipes.updated");
    expect(event.metadata).toEqual({ receitas: 1, ativas: 1 } as Record<string, unknown>);
    const text = JSON.stringify(event);
    expect(text).not.toContain("prefixo");
    expect(text).not.toContain("Produtos da loja");
    expect(text).not.toContain("Produtos publicados do WooCommerce");
  });
});
