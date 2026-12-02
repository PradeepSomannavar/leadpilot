import { describe, it, expect, vi, beforeEach } from "vitest";

const auditSpy = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (e: unknown) => auditSpy(e) }));

import { pickToolsFromMcp } from "@/lib/ai/runtime/tools";
import { auditMcpToolCall } from "@/lib/mcp/audit";
import type { McpAuthResult } from "@/lib/mcp/auth";
import { crmListContactOrders, crmSearchProducts, motivoDoVazioDaBusca } from "@/lib/mcp/tools/comercio";
import type { McpContext } from "@/lib/mcp/types";


function product(over: Record<string, unknown> = {}) {
  return {
    id: "1a1f5f4e-0000-4000-8000-000000000001",
    codigo: "SKU-1",
    nome: "iPhone 15 Pro",
    descricao: null,
    marca: null,
    categoria: null,
    preco_cents: 799000,
    moeda: "BRL",
    controla_estoque: true,
    quantidade: 3,
    ...over,
  };
}

function databaseOfLie(pages: Array<{ linhas: unknown[]; count: number | null }>) {
  const queue = [...pages];
  const next = () => {
    const p = queue.shift() ?? { linhas: [] as unknown[], count: 0 };
    return { data: p.linhas, error: null, count: p.count };
  };
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    in: () => chain,
    is: () => chain,
    range: () => Promise.resolve(next()),
    limit: () => Promise.resolve(next()),
    maybeSingle: () => Promise.resolve({ data: null, error: null, count: null }),

    then: (resolves: (v: unknown) => unknown) => Promise.resolve(next()).then(resolves),
  };
  return { from: () => chain };
}

const auth = {
  organizationId: "bcc12320-f555-4fef-8d90-38a0ac5950e0",
  role: "ai_operator",
  actor: { type: "ai_agent", id: "ag-1", role: "ai_operator" },
  apiTokenId: "d7ba0e68-0000-4000-8000-000000000001",
  scopes: ["mcp:read", "mcp:write"],
} as unknown as McpAuthResult;

function context(supabase: unknown): McpContext {
  return {
    organizationId: auth.organizationId,
    role: auth.role,
    actor: auth.actor,
    apiTokenId: auth.apiTokenId,
    requestId: "3f7c1e50-0000-4000-8000-000000000484",
    supabase,
  } as unknown as McpContext;
}

type Event = { metadata: Record<string, unknown> };


async function run(
  nameOfTool: string,
  pages: Array<{ linhas: unknown[]; count: number | null }>,
  args: Record<string, unknown>,
) {
  const supabase = databaseOfLie(pages);
  const ctx = context(supabase);
  const mounted = pickToolsFromMcp({
    supabase: supabase as never,
    ctx,
    auth,
    toolIds: [nameOfTool],
    handoffToolEnabled: false,
    handoffSignal: { triggered: false },
  });

  const tool = mounted[nameOfTool];
  expect(tool, `a capacidade ${nameOfTool} não foi montada no turno`).toBeDefined();
  const { execute } = tool as unknown as { execute: (a: unknown) => Promise<unknown> };
  const answer = await execute(args);
  const auditorias = auditSpy.mock.calls.map((c) => c[0] as Event);
  return { resposta: answer, auditoria: auditorias.at(-1) };
}

describe("agent product search: 'I didn't find it' is not successful (#484)", () => {
  beforeEach(() => auditSpy.mockClear());

  it("catalog without anything matching becomes an audited failure, with the reason stated", async () => {
    const { resposta: answer, auditoria: audit } = await run(
      crmSearchProducts.name,
      [{ linhas: [], count: 0 }],
      { termo: "iphone", somente_disponiveis: true },
    );



    expect(answer).toMatchObject({ produtos: [] });
    expect((answer as { mensagem: string }).mensagem).toContain("there's nothing with that name in the store's catalog.");



    expect(audit?.metadata.tool_name).toBe("crm_search_products");
    expect(audit?.metadata.success).toBe(false);
    expect(audit?.metadata.desfecho).toBe("sem_resultado");
    expect(audit?.metadata.motivo).toBe("nao_encontrado");
    expect(audit?.metadata.termo).toBe("iphone");

    expect(audit?.metadata.result_bytes).toBe(Buffer.byteLength(JSON.stringify(answer), "utf8"));
  });

  it("product exists but is out of stock: it also fails, and the reason is something else", async () => {
    const { resposta: answer, auditoria: audit } = await run(
      crmSearchProducts.name,
      [{ linhas: [product({ quantidade: 0 })], count: 1 }],
      { termo: "iphone", somente_disponiveis: true },
    );

    expect((answer as { mensagem: string }).mensagem).toContain("that product exists in the catalog, but it's out of stock.");
    expect(audit?.metadata.success).toBe(false);


    expect(audit?.metadata.motivo).toBe("sem_estoque");
  });

  it("whoever THINKS continues to be successful (the repair did not become a general failure)", async () => {
    const { resposta: answer, auditoria: audit } = await run(
      crmSearchProducts.name,
      [{ linhas: [product()], count: 1 }],
      { termo: "iphone", somente_disponiveis: true },
    );

    expect((answer as { produtos: unknown[] }).produtos).toHaveLength(1);
    expect(audit?.metadata.success).toBe(true);
    expect(audit?.metadata).not.toHaveProperty("desfecho");
    expect(audit?.metadata.termo).toBe("iphone");

    expect(audit?.metadata.result_bytes).toBe(Buffer.byteLength(JSON.stringify(answer), "utf8"));
  });

  it("void that is ANSWER continues success: contact without requests", async () => {
    const { resposta: answer, auditoria: audit } = await run(crmListContactOrders.name, [{ linhas: [], count: 0 }], {
      contact_id: "bcc12320-f555-4fef-8d90-38a0ac5950e0",
      limite: 5,
    });

    expect((answer as { pedidos: unknown[] }).pedidos).toEqual([]);
    expect(audit?.metadata.success).toBe(true);
  });
});

describe("what the panel can now tell", () => {
  beforeEach(() => auditSpy.mockClear());

  it("auditMcpToolCall takes outcome and reason to metadata", async () => {
    await auditMcpToolCall({
      ctx: context(databaseOfLie([])),
      toolName: "crm_search_products",
      args: { termo: "iphone" },
      durationMs: 7,
      success: false,
      desfecho: "sem_resultado",
      motivo: "nao_encontrado",
    });

    const event = auditSpy.mock.calls[0]![0] as Event;
    expect(event.metadata).toMatchObject({
      success: false,
      desfecho: "sem_resultado",
      motivo: "nao_encontrado",
    });

    expect(event.metadata.tool_name).toBe("crm_search_products");
  });

  it("call without outcome does not win the keys (nothing changes for those who do not declare)", async () => {
    await auditMcpToolCall({
      ctx: context(databaseOfLie([])),
      toolName: "crm_list_leads",
      args: {},
      durationMs: 4,
      success: true,
    });

    const event = auditSpy.mock.calls[0]![0] as Event;
    expect(event.metadata.success).toBe(true);
    expect(event.metadata).not.toHaveProperty("desfecho");
    expect(event.metadata).not.toHaveProperty("motivo");

    expect(event.metadata).not.toHaveProperty("termo");
  });

  it("the TERM sought goes up to metadata.termo (#484, path 2)", async () => {
    await auditMcpToolCall({
      ctx: context(databaseOfLie([])),
      toolName: "crm_search_products",
      args: { termo: "iphone" },
      durationMs: 7,
      success: false,
      desfecho: "sem_resultado",
      motivo: "nao_encontrado",
      termo: "iphone",
    });

    const event = auditSpy.mock.calls[0]![0] as Event;


    expect(event.metadata.termo).toBe("iphone");
  });
});

describe("reasonDoVazioDaBusca: only empty DECLARED account", () => {
  it("list with item is never empty, no matter how many times the reason appears", () => {
    expect(motivoDoVazioDaBusca({ produtos: [product()], motivo: "nao_encontrado" })).toBeNull();
  });

  it("empty for no reason continues to be successful — that was what the defect required so as not to spread", () => {
    expect(motivoDoVazioDaBusca({ produtos: [] })).toBeNull();
    expect(motivoDoVazioDaBusca({ produtos: [], motivo: "" })).toBeNull();
    expect(motivoDoVazioDaBusca(null)).toBeNull();
  });

  it("empty with reason returns the reason, which is what the audit records", () => {
    expect(motivoDoVazioDaBusca({ produtos: [], motivo: "varredura_parcial" })).toBe("varredura_parcial");
  });
});
