import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auditSpy = vi.fn();
vi.mock("@/lib/mcp/audit", () => ({ auditMcpToolCall: (e: unknown) => auditSpy(e) }));

const CONNECTION = {
  id: "conn-1",
  organizationId: "00000000-0000-4000-8000-000000000001",
  dbType: "postgres",
  label: "Outro CRM",
  maxRows: 200,
  maxFilters: 20,
  maxResponseBytes: 30_000,
  sourceMode: "all",
  fontes: [],
};
const dialect = {
  listarTabelas: async () => [],
  colunasDaTabela: async () => new Set(["id", "cpf"]),
  lerTabela: async () => ({ colunas: ["id"], linhas: [{ id: "1" }], limite: 20, offset: 0 }),
  catalogoCompleto: async () => [],
};
vi.mock("@/lib/external-db/acesso", () => ({
  abrirAcesso: async () => ({ ok: true, conexao: CONNECTION, dialeto: dialect }),
}));


function supabaseFake() {
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: async () => ({ data: [{ id: "conn-1", label: "Outro CRM" }], error: null }),
  };
  return { from: () => chain };
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => supabaseFake() }));

const { pickToolsFromMcp } = await import("@/lib/ai/runtime/tools");
const { createMcpServer } = await import("@/lib/mcp/server");

const CPF = "123.456.789-00";
const ARGS = {
  schema: "public",
  tabela: "clientes",
  filtros: [{ coluna: "cpf", operador: "eq", valor: CPF }],
};

const auth = {
  organizationId: CONNECTION.organizationId,
  role: "ai_operator",
  actor: { type: "ai_agent", id: "ag-1", role: "ai_operator" },
  apiTokenId: "tok",
  scopes: ["mcp:read"],
} as never;

function argsAuditados(): unknown {
  expect(auditSpy).toHaveBeenCalledOnce();
  const event = auditSpy.mock.lastCall![0] as { args: unknown; success: boolean };


  expect(event.success).toBe(true);
  return event.args;
}

beforeEach(() => auditSpy.mockClear());

describe("query to the external bank: the filter value does not go to the audit", () => {
  it("by the agent's shift", async () => {
    const supabase = supabaseFake();
    const mounted = pickToolsFromMcp({
      supabase: supabase as never,
      ctx: {
        organizationId: CONNECTION.organizationId,
        role: "ai_operator",
        actor: { type: "ai_agent", id: "ag-1" },
        apiTokenId: "tok",
        requestId: "req-1",
        supabase,
      } as never,
      auth,
      toolIds: ["crm_query_external_data"],
      handoffToolEnabled: false,
      modulosLigados: ["banco_externo"],
      handoffSignal: { triggered: false },
    });
    const { execute } = mounted.crm_query_external_data as unknown as {
      execute: (a: unknown) => Promise<unknown>;
    };
    await execute(ARGS);

    const args = argsAuditados();
    expect(JSON.stringify(args)).not.toContain(CPF);
    expect(args).toMatchObject({ tabela: "clientes", filtros: [{ coluna: "cpf", operador: "eq" }] });
  });

  it("by public MCP server", async () => {
    const server = createMcpServer(auth, "req-1", ["banco_externo"]);
    const [customer, serverLocal] = InMemoryTransport.createLinkedPair();
    await server.connect(serverLocal);
    const client = new Client({ name: "teste", version: "0.0.0" });
    await client.connect(customer);
    await client.callTool({ name: "crm_query_external_data", arguments: ARGS });
    await client.close();

    const args = argsAuditados();
    expect(JSON.stringify(args)).not.toContain(CPF);
    expect(args).toMatchObject({ tabela: "clientes", filtros: [{ coluna: "cpf", operador: "eq" }] });
  });
});
