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
  acessar: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: deps.admin }));
vi.mock("@/lib/installation/modulos", () => ({ isModuleEnabled: deps.modulo }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: deps.rate }));
vi.mock("@/lib/external-db/receitas/instancias", () => ({
  readRecipesFromDatabase: deps.receitas,
}));
vi.mock("@/lib/external-db/receitas/registro", () => ({ receitaDe: deps.receitaDe }));
import type { receitaDe } from "@/lib/external-db/receitas/registro";
vi.mock("@/lib/external-db/acesso", () => ({ openAccess: deps.acessar }));

import { POST } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const ID = "22222222-2222-4222-8222-222222222222";
const INSTANCIA_ID = "33333333-3333-4333-8333-333333333333";

function database(response: { data: unknown; error?: unknown }) {
  const seen: { select?: string; eq: Array<[string, unknown]> } = { eq: [] };
  const chain: Record<string, unknown> = {};
  chain.select = (cols: string) => ((seen.select = cols), chain);
  chain.eq = (c: string, v: unknown) => (seen.eq.push([c, v]), chain);
  chain.maybeSingle = async () => ({ data: response.data, error: response.error ?? null });
  return { visto: seen, client: { from: () => chain } };
}

function post(body: unknown) {
  return new NextRequest(
    `http://localhost/api/v1/external-db/connections/${ID}/recipes/preview`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
}
const ctx = { params: Promise.resolve({ id: ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  deps.modulo.mockResolvedValue(true);
  deps.support.mockResolvedValue(null);
  deps.rate.mockResolvedValue({ allowed: true });
  deps.role.mockResolvedValue({
    ok: true,
    user: { id: "u-1", idioma: "pt-BR" },
    org: { orgId: ORG, role: "admin" },
  });
  deps.receitas.mockReturnValue({
    ok: true,
    instancias: [
      { id: INSTANCIA_ID, receita: "woocommerce-produtos", rotulo: "Products", fixos: { prefixo: "wp_" }, ativa: true },
    ],
  });
  deps.receitaDe.mockReturnValue({
    id: "woocommerce-produtos",
    motores: ["mysql"],
    parametrosDaBusca: {
      parse: (v: unknown) => v,
    },
    tabelas: () => ["wp_posts", "wp_postmeta"],
    colunas: () => ({ "wp_posts": ["ID", "post_title"] }),
    montar: () => ({ sql: "select ...", valores: [] }),
    tetoDeItens: 5,
  } as unknown as ReturnType<typeof receitaDe>);
  deps.acessar.mockResolvedValue({
    ok: true,
    conexao: { id: ID, organizationId: ORG },
    dialeto: {
      executarReceita: vi.fn(async () => ({
        colunas: ["id", "titulo"],
        linhas: [{ id: "1", titulo: "Camisa" }],
        limite: 5,
        offset: 0,
        truncado: false,
      })),
    },
  });
});

describe("POST /connections/:id/recipes/preview", () => {
  it("requireSupportWrite and requireRole('admin') are respected", async () => {
    deps.support.mockResolvedValue(new Response(null, { status: 403 }));
    const res = await POST(post({ instancia_id: INSTANCIA_ID }), ctx);
    expect(res.status).toBe(403);
    expect(deps.role).not.toHaveBeenCalled();

    deps.support.mockResolvedValue(null);
    deps.role.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    const res2 = await POST(post({ instancia_id: INSTANCIA_ID }), ctx);
    expect(res2.status).toBe(403);
    expect(deps.support).toHaveBeenCalled();
  });

  it("the organization comes from the session (organization_id)", async () => {
    const { visto: seen, client } = database({ data: { receitas: [INSTANCIA_ID], db_type: "mysql" } });
    deps.admin.mockReturnValue(client);
    await POST(post({ instancia_id: INSTANCIA_ID, busca: { termos: ["camisa"] } }), ctx);
    expect(seen.eq[0]).toEqual(["organization_id", ORG]);
    expect(seen.eq[1]).toEqual(["id", ID]);
  });

  it("nonexistent instance → 404", async () => {
    deps.receitas.mockReturnValue({ ok: true, instancias: [] });
    const { client } = database({ data: { receitas: [], db_type: "mysql" } });
    deps.admin.mockReturnValue(client);

    const res = await POST(post({ instancia_id: "00000000-0000-0000-0000-000000000000" }), ctx);

    expect(res.status).toBe(404);
    expect(deps.acessar).not.toHaveBeenCalled();
  });

  it("invalid search parameters → 422", async () => {
    deps.receitaDe.mockReturnValue({
      id: "woocommerce-produtos",
      motores: ["mysql"],
      parametrosDaBusca: {
        parse: () => {
          throw new Error("preco_max deve ser número");
        },
      } as unknown as NonNullable<ReturnType<typeof receitaDe>>["parametrosDaBusca"],
    });

    const res = await POST(post({ instancia_id: INSTANCIA_ID, busca: { preco_max: "lixo" } }), ctx);

    expect(res.status).toBe(422);
    const text = JSON.stringify(await res.json());
    expect(text).toContain("validation_failed");
    expect(deps.acessar).not.toHaveBeenCalled();
  });

  it("source not released → fonte_nao_liberada (with a stub dialect)", async () => {
    deps.acessar.mockResolvedValue({
      ok: true,
      conexao: { id: ID, organizationId: ORG },
      dialeto: {
        executarReceita: vi.fn(async () => {
          throw Object.assign(new Error("fonte_nao_liberada"), { name: "FonteNaoLiberadaError" });
        }),
      },
    });

    const res = await POST(post({ instancia_id: INSTANCIA_ID }), ctx);

    expect(res.status).toBe(422);
    const text = JSON.stringify(await res.json());
    expect(text).toContain("fonte_nao_liberada");
  });

  it("success: audit with counts only, no row values", async () => {
    const { client } = database({ data: { receitas: [INSTANCIA_ID], db_type: "mysql" } });
    deps.admin.mockReturnValue(client);

    const res = await POST(post({ instancia_id: INSTANCIA_ID, busca: { termos: ["camisa"], preco_max: 60 } }), ctx);

    expect(res.status).toBe(200);
    expect(deps.acessar).toHaveBeenCalled();
    expect(deps.audit).toHaveBeenCalledOnce();
    const event = deps.audit.mock.calls[0]![0] as {
      action: string;
      metadata: Record<string, unknown>;
    };
    expect(event.action).toBe("external_db_recipes.previewed");
    expect(event.metadata).toEqual({
      instancia: INSTANCIA_ID,
      receita: "woocommerce-produtos",
      linhas: 1,
      colunas: 2,
      truncado: false,
    } as Record<string, unknown>);
    const text = JSON.stringify(event.metadata);
    expect(text).not.toContain("Camisa");
    expect(text).not.toContain("camisa");
    expect(text).not.toContain("60");
  });

  it("with two terms, the dialect receives limiteMax = 2 × the per-term limit", async () => {
    let receivedMaxLimit: number | undefined;
    const executarReceita = vi.fn(async (_options: unknown, opts?: { limiteMax?: number }) => {
      receivedMaxLimit = opts?.limiteMax;
      return {
        colunas: ["id", "titulo"],
        linhas: [{ id: "1", titulo: "Camisa" }],
        limite: 5,
        offset: 0,
        truncado: false,
      };
    });
    deps.acessar.mockResolvedValue({
      ok: true,
      conexao: { id: ID, organizationId: ORG },
      dialeto: { executarReceita },
    });
    const { client } = database({ data: { receitas: [INSTANCIA_ID], db_type: "mysql" } });
    deps.admin.mockReturnValue(client);

    const res = await POST(
      post({ instancia_id: INSTANCIA_ID, busca: { termos: ["camiseta", "sorvete"] } }),
      ctx,
    );

    expect(res.status).toBe(200);
    expect(executarReceita).toHaveBeenCalledTimes(1);
    expect(receivedMaxLimit).toBe(10);
  });
});
