import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { EngineOperations } from "@/lib/external-db/dialect";
import type { ExternalConnection } from "@/lib/external-db/types";
import type { McpContext } from "@/lib/mcp/types";

const m = vi.hoisted(() => ({
  modulo: vi.fn(),
  executar: vi.fn(),
  admin: vi.fn(),
}));

vi.mock("@/lib/installation/modules", () => ({ isModuleEnabled: m.modulo }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: m.admin }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: true }) }));
vi.mock("@/lib/audit", () => ({ audit: async () => {} }));
vi.mock("@/lib/external-db/guardas", () => ({
  validateDatabaseHost: async () => ({ ok: true, enderecos: ["203.0.113.10"] }),
}));
vi.mock("@/lib/crypto/aes_gcm", async (orig) => ({
  ...(await orig<typeof import("@/lib/crypto/aes_gcm")>()),
  decryptKey: () => "senha",
  byteaToBuffer: () => Buffer.alloc(0),
}));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({
    ok: true,
    user: { id: "u-1", idioma: "pt-BR" },
    org: { orgId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", role: "admin" },
  }),
}));
vi.mock("@/lib/external-db/drivers", async () => {
  const { createReadDialect: createReadingDialect } = await import("@/lib/external-db/dialect");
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
          : ["ID", "post_title", "post_status", "post_type", "guid", "post_excerpt"],
      ),
    }),
    lerTabela: async () => {
      throw new Error("não usado");
    },
    schemaDasReceitas: () => "loja",
    executarReceita: m.executar,
  };
  return {
    openDialect: (c: ExternalConnection) => createReadingDialect(ops, { modo: c.sourceMode, fontes: c.fontes }),
  };
});

import { crmQueryRevenue } from "@/lib/mcp/tools/external-recipes";

import { POST } from "./route";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CONNECTION_ID = "11111111-1111-4111-8111-111111111111";
const INSTANCIA = "55555555-5555-4555-8555-555555555555";

function row(over: Record<string, unknown> = {}, instancia: Record<string, unknown> = {}) {
  return {
    id: CONNECTION_ID,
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
    recipes: [
      { id: INSTANCIA, recipe: "woocommerce_products", label: "Products", description: "", fixed_parameters: { prefix: "wp_" }, active: true, ...instancia },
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

const previa = (busca: unknown = { termos: ["camiseta"] }) =>
  POST(
    new NextRequest(`http://localhost/api/v1/external-db/connections/${CONNECTION_ID}/recipes/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ instancia_id: INSTANCIA, busca }),
    }),
    { params: Promise.resolve({ id: CONNECTION_ID }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  m.modulo.mockResolvedValue(true);
  m.executar.mockResolvedValue({ colunas: ["id"], linhas: [{ id: 1 }], truncado: false });
});

describe("POST recipes/preview — state checked before the source database", () => {
  it("control: connection active, module on → 200 and the recipe runs once", async () => {
    m.admin.mockReturnValue(database([row()]));
    const res = await previa();
    expect(res.status).toBe(200);
    expect(m.executar).toHaveBeenCalledTimes(1);
  });

  it("connection disabled: doesn't run and doesn't answer 200", async () => {
    m.admin.mockReturnValue(database([row({ enabled: false })]));
    const res = await previa();
    expect(res.status).not.toBe(200);
    expect(m.executar).not.toHaveBeenCalled();
  });

  it("banco_externo module off: 404 and doesn't run", async () => {
    m.modulo.mockResolvedValue(false);
    m.admin.mockReturnValue(database([row()]));
    const res = await previa();
    expect(res.status).toBe(404);
    expect(m.executar).not.toHaveBeenCalled();
  });

  it("connection from another organization: 404 and doesn't run", async () => {
    m.admin.mockReturnValue(database([row({ organization_id: OTHER_ORG })]));
    const res = await previa();
    expect(res.status).toBe(404);
    expect(m.executar).not.toHaveBeenCalled();
  });

  it("`list` scope without the recipe's tables: 422 fonte_nao_liberada, doesn't run", async () => {
    m.admin.mockReturnValue(
      database([row({ source_mode: "list", sources: [{ schema: "loja", table: "wp_users", columns: null, description: "" }] })]),
    );
    const res = await previa();
    expect(res.status).toBe(422);
    expect(m.executar).not.toHaveBeenCalled();
  });

  it("the row ceiling (limiteMax) is the SAME as the agent tool's, for the same connection and search", async () => {
    const busca = { termos: ["camiseta", "sorvete", "boné"], limite: 4 };
    const connection = row({ max_rows: 7 });

    m.admin.mockReturnValue(database([connection]));
    await previa(busca);
    const daPrevia = m.executar.mock.calls[0]![1];

    m.executar.mockClear();
    await crmQueryRevenue.handler(
      { acao: "executar", connection_id: CONNECTION_ID, instancia_id: INSTANCIA, busca },
      { organizationId: ORG, role: "agent", actor: { type: "ai_agent", id: "a" }, apiTokenId: "t", requestId: "r", supabase: database([connection]) } as unknown as McpContext,
    );
    const fromTool = m.executar.mock.calls[0]![1];

    expect(daPrevia).toEqual(fromTool);
    expect(daPrevia.limiteMax).toBe(7);
  });

  it("INACTIVE instance: the preview runs (by design — the admin tests before activating; the screen offers the button)", async () => {
    m.admin.mockReturnValue(database([row({}, { active: false })]));
    const res = await previa();
    expect(res.status).toBe(200);
    expect(m.executar).toHaveBeenCalledTimes(1);
  });
});
