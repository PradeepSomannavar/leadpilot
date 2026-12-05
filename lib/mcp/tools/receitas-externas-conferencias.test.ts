import { beforeEach, describe, expect, it, vi } from "vitest";

import type { EngineOperations } from "@/lib/external-db/dialeto";
import type { ExternalConnection } from "@/lib/external-db/types";
import type { McpContext } from "@/lib/mcp/types";

const m = vi.hoisted(() => ({
  modulo: vi.fn(),
  executar: vi.fn(),
  auditados: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/instalacao/modulos", () => ({ isModuleEnabled: m.modulo }));
vi.mock("@/lib/external-db/guardas", () => ({
  validateDatabaseHost: async () => ({ ok: true, enderecos: ["203.0.113.10"] }),
}));
vi.mock("@/lib/crypto/aes_gcm", async (orig) => ({
  ...(await orig<typeof import("@/lib/crypto/aes_gcm")>()),
  decryptKey: () => "senha",
  byteaToBuffer: () => Buffer.alloc(0),
}));
vi.mock("@/lib/external-db/drivers", async () => {
  const { createReadDialect: createDialectOfReading } = await import("@/lib/external-db/dialeto");
  const columns = (names: string[]) => names.map((name, i) => ({ nome: name, tipo: "text", nulavel: true, posicao: i }));
  const ops: EngineOperations = {
    listarTabelas: async () => [],
    descreverTabela: async (schema, table) => ({
      schema,
      nome: table,
      tipo: "tabela",
      chavePrimaria: [],
      estimativaLinhas: 0,
      colunas: columns(
        table.endsWith("postmeta")
          ? ["meta_id", "post_id", "meta_key", "meta_value"]
          : ["ID", "post_title", "post_status", "post_type", "guid", "post_excerpt", "post_author"],
      ),
    }),
    lerTabela: async () => {
      throw new Error("não usado");
    },
    schemaDasReceitas: () => "loja",
    executarReceita: m.executar,
  };
  return {
    openDialect: (c: ExternalConnection) => createDialectOfReading(ops, { modo: c.sourceMode, fontes: c.fontes }),
  };
});
vi.mock("@/lib/audit", () => ({
  audit: async (e: Record<string, unknown>) => {
    m.auditados.push(e);
  },
}));

import { auditMcpToolCall } from "@/lib/mcp/audit";

import { crmConsultarReceita } from "./receitas-externas";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CONNECTION = "11111111-1111-4111-8111-111111111111";
const INSTANCE = "55555555-5555-4555-8555-555555555555";

function row(over: Record<string, unknown> = {}, instance: Record<string, unknown> = {}) {
  return {
    id: CONNECTION,
    organization_id: ORG,
    db_type: "mysql",
    label: "loja",
    host: "db.loja.example",
    port: 3306,
    database_name: "loja",
    username: "leitor",
    password_encrypted: "\\x00",
    password_iv: "\\x00",
    password_tag: "\\x00",
    ssl_mode: "require",
    enabled: true,
    max_rows: 200,
    max_filters: 20,
    max_response_bytes: 30000,
    customer_key_column: null,
    customer_key_kind: null,
    source_mode: "all",
    sources: [],
    updated_at: "2026-10-21T00:00:00Z",
    receitas: [
      {
        id: INSTANCE,
        receita: "woocommerce-produtos",
        rotulo: "Products",
        descricao: "",
        fixos: { prefixo: "wp_" },
        ativa: true,
        ...instance,
      },
    ],
    ...over,
  };
}


function database(rows: Array<Record<string, unknown>>) {
  return {
    from: (table: string) => {
      if (table !== "external_db_connections") throw new Error(`tabela inesperada: ${table}`);
      const filters: Array<[string, unknown]> = [];
      const chain = {
        select: () => chain,
        eq: (c: string, v: unknown) => (filters.push([c, v]), chain),
        maybeSingle: async () => ({
          data: rows.find((l) => filters.every(([c, v]) => l[c] === v)) ?? null,
          error: null,
        }),
      };
      return chain;
    },
  };
}

function ctx(supabase: unknown, organizationId = ORG): McpContext {
  return {
    organizationId,
    role: "agent",
    actor: { type: "ai_agent", id: "agente-1" },
    apiTokenId: "tok-1",
    requestId: "req-1",
    supabase,
  } as unknown as McpContext;
}

const execute = (supabase: unknown, org = ORG, search: unknown = { termos: ["camiseta"] }) =>
  crmConsultarReceita.handler(
    { acao: "executar", connection_id: CONNECTION, instancia_id: INSTANCE, busca: search },
    ctx(supabase, org),
  ) as Promise<Record<string, unknown>>;

beforeEach(() => {
  vi.clearAllMocks();
  m.auditados.length = 0;
  m.modulo.mockResolvedValue(true);
  m.executar.mockResolvedValue({ colunas: ["id", "titulo"], linhas: [{ id: 1, titulo: "x" }], truncado: false });
});

describe("crm_consultar_receita executar — conferências before of tocar the database of origem", () => {
  it("controle: tudo in ordem, the receita roda the vez", async () => {
    const r = await execute(database([row()]));
    expect(r).not.toHaveProperty("erro");
    expect(m.executar).toHaveBeenCalledTimes(1);
  });

  it("conexãthe of outra organizaçãthe: nãthe roda", async () => {
    const r = await execute(database([row({ organization_id: OTHER_ORG })]));
    expect(r.erro).toBe("nao_encontrada");
    expect(m.executar).not.toHaveBeenCalled();
  });

  it("conexãthe desativada: nãthe roda", async () => {
    const r = await execute(database([row({ enabled: false })]));
    expect(r).toHaveProperty("erro");
    expect(m.executar).not.toHaveBeenCalled();
  });

  it("módulo banco_externo disabled: nãthe roda", async () => {
    m.modulo.mockResolvedValue(false);
    const r = await execute(database([row()]));
    expect(r).toHaveProperty("erro");
    expect(m.executar).not.toHaveBeenCalled();
  });

  it("instância of receita DESATIVADA by the administrator: nãthe roda", async () => {
    const r = await execute(database([row({}, { ativa: false })]));
    expect(r).toHaveProperty("erro");
    expect(m.executar).not.toHaveBeenCalled();
  });

  it("escopo `list` without the tabelas of the receita: fonte_nao_liberada, nãthe roda", async () => {
    const r = await execute(
      database([row({ source_mode: "list", sources: [{ schema: "loja", tabela: "wp_users", colunas: null, descricao: "" }] })]),
    );
    expect(r.erro).toBe("fonte_nao_liberada");
    expect(m.executar).not.toHaveBeenCalled();
  });

  it("escopo `list` with the coluna of the receita escondida: nãthe roda", async () => {
    const r = await execute(
      database([
        row({
          source_mode: "list",
          sources: [
            { schema: "loja", tabela: "wp_posts", colunas: ["ID", "post_title"], descricao: "" },
            { schema: "loja", tabela: "wp_postmeta", colunas: null, descricao: "" },
          ],
        }),
      ]),
    );
    expect(r.erro).toBe("fonte_nao_liberada");
    expect(m.executar).not.toHaveBeenCalled();
  });

  it("escopo `list` with tabelas and colunas liberadas: roda (controle of the escopo)", async () => {
    const r = await execute(
      database([
        row({
          source_mode: "list",
          sources: [
            { schema: "loja", tabela: "wp_posts", colunas: null, descricao: "" },
            { schema: "loja", tabela: "wp_postmeta", colunas: null, descricao: "" },
          ],
        }),
      ]),
    );
    expect(r).not.toHaveProperty("erro");
    expect(m.executar).toHaveBeenCalledTimes(1);
  });
});

describe("crm_consultar_receita — audit registra the fato, nãthe the conteúof the of the busca", () => {
  it("the valores of the busca nãthe chegam to the metadata of the audit (mesma regra of the dois ingressos)", async () => {
    const TERM = "termo-sentinela-q7z";
    const PRICE = 98765.43;
    const args = {
      acao: "executar",
      connection_id: CONNECTION,
      instancia_id: INSTANCE,
      busca: { termos: [TERM], preco_max: PRICE },
    };

    const argsAudit = crmConsultarReceita.redigirParaAuditoria
      ? crmConsultarReceita.redigirParaAuditoria(args)
      : args;
    await auditMcpToolCall({
      ctx: ctx(database([])),
      toolName: crmConsultarReceita.name,
      args: argsAudit,
      durationMs: 1,
      success: true,
    });

    expect(m.auditados).toHaveLength(1);
    const stored = JSON.stringify(m.auditados[0]!.metadata);
    expect(stored).not.toContain(TERM);
    expect(stored).not.toContain(String(PRICE));

    expect(stored).toContain(INSTANCE);
    expect(stored).toContain(CONNECTION);
  });

  it("the busca that nãthe é objeto nãthe chega to the audit nem how texto", () => {
    const TERM = "termo-solto-k3w";
    const written = crmConsultarReceita.redigirParaAuditoria!({
      acao: "executar",
      connection_id: CONNECTION,
      instancia_id: INSTANCE,
      busca: TERM,
    });
    expect(JSON.stringify(written)).not.toContain(TERM);
    expect(written.instancia_id).toBe(INSTANCE);
  });
});
