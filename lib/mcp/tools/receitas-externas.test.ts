import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as Registro from "@/lib/external-db/receitas/registro";

const mocks = vi.hoisted(() => ({ abrirAcesso: vi.fn(), receitaDe: vi.fn() }));

vi.mock("@/lib/external-db/acesso", () => ({ abrirAcesso: mocks.abrirAcesso }));

vi.mock("@/lib/external-db/receitas/registro", async (importOriginal) => ({
  ...(await importOriginal<typeof Registro>()),
  receitaDe: mocks.receitaDe,
}));

import { crmConsultarReceita } from "./receitas-externas";
import { criarProcedenciaDeImagens } from "@/lib/agent-engine/agent/imagem-por-url";
import type { McpContext } from "@/lib/mcp/types";

const SENTINEL_ORG = "org-sentinela-isolamento";
const CONNECTION = "11111111-1111-4111-8111-111111111111";
const INSTANCE_ID = "55555555-5555-4555-8555-555555555555";

const INSTANCE = {
  id: INSTANCE_ID,
  receita: "woocommerce-produtos",
  rotulo: "WooCommerce store products",
  descricao: "",
  fixos: { prefixo: "wp_" },
  ativa: true,
};

const RECIPE = {
  id: "woocommerce-produtos",
  motores: ["mysql"],
  tetoDeItens: 5,
  parametrosDaBusca: { parse: (v: unknown) => v },
  tabelas: () => ["wp_posts"],
  colunas: () => ({ wp_posts: ["ID", "post_title"] }),
  montar: vi.fn((_fixed: unknown, _search: unknown, _limitItems: number) => ({
    sql: "select ...",
    valores: [] as unknown[],
  })),
};


function supabaseMock(eqCalls: Array<string[]>, connection: unknown) {
  const chain = {
    select: () => chain,
    eq: (column: string, value: unknown) => {
      eqCalls.push([column, String(value)]);
      return chain;
    },
    maybeSingle: async () => ({ data: connection, error: null }),
  };
  return {
    from: (table: string) => {
      if (table !== "external_db_connections") {
        throw new Error(`tabela inesperada: ${table}`);
      }
      return chain;
    },
  };
}

function ctxWithSupabase(
  organizationId: string,
  supabase: ReturnType<typeof supabaseMock>,
  eqCalls: Array<string[]>,
): McpContext & { eqChamadas: Array<string[]> } {
  return {
    organizationId,
    role: "agent",
    actor: { type: "ai_agent", id: "agent-1" },
    apiTokenId: "tok-1",
    requestId: "req-1",
    supabase,
    eqChamadas: eqCalls,
  } as unknown as McpContext & { eqChamadas: Array<string[]> };
}

describe("crm_consultar_receita — isolamento by organizaçãthe", () => {
  it("usa the organization_id of the ctx in the query (NEVER of the argumento)", async () => {
    const eqCalls: Array<string[]> = [];
    const ctx = ctxWithSupabase(
      SENTINEL_ORG,
      supabaseMock(eqCalls, null),
      eqCalls,
    );

    await crmConsultarReceita.handler(
      { acao: "listar", connection_id: "conn-1" },
      ctx,
    );
    const orgCall = ctx.eqChamadas.find(([c]) => c === "organization_id");
    expect(orgCall, "a query deve filtrar por organization_id").toBeDefined();
    expect(orgCall![1]).toBe(SENTINEL_ORG);
  });

  it("read of any outra tabela lançthe (dublê confere the tabela)", async () => {
    const eqCalls: Array<string[]> = [];
    const ctx = ctxWithSupabase(
      SENTINEL_ORG,
      supabaseMock(eqCalls, null),
      eqCalls,
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const from = (ctx.supabase as any).from;
    expect(() => from("external_db_connections_safe")).toThrow(/tabela inesperada/);
  });
});

describe("crm_consultar_receita — execuçãthe respeita limite and max_rows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.receitaDe.mockReturnValue(RECIPE);
  });

  it("max_rows of the conexãthe menor that the teto: the limiteMax passado to the dialeto respeita the max_rows", async () => {
    const executeRecipe = vi.fn(async (_query: unknown, _options: { limiteMax?: number }) => ({
      colunas: ["id", "titulo"],
      linhas: [] as unknown[],
      truncado: false,
    }));
    mocks.abrirAcesso.mockResolvedValue({ ok: true, dialeto: { executarReceita: executeRecipe } });

    const connection = { id: CONNECTION, db_type: "mysql", receitas: [INSTANCE], max_rows: 3 };
    const eqCalls: Array<string[]> = [];
    const ctx = ctxWithSupabase(
      "org-1",
      supabaseMock(eqCalls, connection),
      eqCalls,
    );

    const res = await crmConsultarReceita.handler(
      {
        acao: "executar",
        connection_id: CONNECTION,
        instancia_id: INSTANCE_ID,
        busca: { termos: ["camisa"] },
      },
      ctx,
    );

    expect(res).not.toHaveProperty("erro");
    expect(executeRecipe).toHaveBeenCalledTimes(1);
    expect(executeRecipe.mock.calls[0]![1].limiteMax).toBe(3);
  });

  it("the célula chega inteira to the result: the coluna of foto counts how procedência", async () => {
    const photo = "https://exemplo.test/casas/1.jpg";
    const executeRecipe = vi.fn(async (_query: unknown, _options: { limiteMax?: number }) => ({
      colunas: ["id", "foto"],
      linhas: [{ id: 1, foto: photo }] as unknown[],
      truncado: false,
    }));
    mocks.abrirAcesso.mockResolvedValue({ ok: true, dialeto: { executarReceita: executeRecipe } });
    const eqCalls: Array<string[]> = [];
    const connection = { id: CONNECTION, db_type: "mysql", receitas: [INSTANCE], max_rows: 200 };
    const ctx = ctxWithSupabase("org-1", supabaseMock(eqCalls, connection), eqCalls);

    const res = await crmConsultarReceita.handler(
      { acao: "executar", connection_id: CONNECTION, instancia_id: INSTANCE_ID, busca: { termos: ["casa"] } },
      ctx,
    );
    const provenance = criarProcedenciaDeImagens();
    provenance.registrar(res, {});
    expect(provenance.viu(photo)).toBe(true);
  });

  it("limite pedido menor that the teto: montar recebe esse limite", async () => {
    const executeRecipe = vi.fn(async (_query: unknown, _options: { limiteMax?: number }) => ({
      colunas: ["id", "titulo"],
      linhas: [] as unknown[],
      truncado: false,
    }));
    mocks.abrirAcesso.mockResolvedValue({ ok: true, dialeto: { executarReceita: executeRecipe } });

    const connection = { id: CONNECTION, db_type: "mysql", receitas: [INSTANCE], max_rows: 200 };
    const eqCalls: Array<string[]> = [];
    const ctx = ctxWithSupabase(
      "org-1",
      supabaseMock(eqCalls, connection),
      eqCalls,
    );

    await crmConsultarReceita.handler(
      {
        acao: "executar",
        connection_id: CONNECTION,
        instancia_id: INSTANCE_ID,
        busca: { limite: 2, termos: ["camisa"] },
      },
      ctx,
    );

    expect(RECIPE.montar).toHaveBeenCalledTimes(1);
    expect(RECIPE.montar.mock.calls[0]![2]).toBe(2);
  });
});
