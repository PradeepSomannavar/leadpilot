import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auditSpy = vi.fn();
const ceilingSpy = vi.fn(async () => undefined);
const tables: string[] = [];
vi.mock("@/lib/mcp/audit", () => ({ auditMcpToolCall: (e: unknown) => auditSpy(e) }));
vi.mock("@/lib/mcp/rate-limit", () => ({ verificarTetoMcp: (...a: unknown[]) => ceilingSpy(...(a as [])) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      tables.push(table);
      if (table !== "lgpd_requests") throw new Error(`tabela_inesperada:${table}`);
      const c: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order", "limit"]) c[m] = () => c;
      c.then = (ok: (v: unknown) => unknown) =>
        ok({ data: [{ id: "p1", request_type: "redact", status: "pending" }], error: null });
      return c;
    },
  }),
}));

const { createMcpServer } = await import("@/lib/mcp/server");
const { allTools } = await import("@/lib/mcp/tools");

const AUTH = {
  organizationId: "00000000-0000-4000-8000-00000000000b",
  role: "admin" as const,
  actor: { type: "api_token" as const, id: "tok", role: "admin" as const },
  apiTokenId: "tok",
  scopes: ["mcp:read"],
};

async function call(orgSuspended: boolean, name: string, args: Record<string, unknown>) {
  const server = createMcpServer(orgSuspended ? { ...AUTH, orgSuspensa: true } : AUTH, "req-1");
  const [customer, serverLocal] = InMemoryTransport.createLinkedPair();
  await server.connect(serverLocal);
  const client = new Client({ name: "teste", version: "0.0.0" });
  await client.connect(customer);
  const r = (await client.callTool({ name, arguments: args })) as {
    isError?: boolean;
    content: Array<{ text: string }>;
  };
  await client.close();
  return { isError: r.isError === true, texto: r.content[0]?.text ?? "" };
}

beforeEach(() => {
  auditSpy.mockClear();
  ceilingSpy.mockClear();
  tables.length = 0;
});

describe("MCP with the company suspended", () => {
  it("only the privacy tool declares that it serves a suspended company", () => {
    expect(allTools.filter((t) => t.permiteOrgSuspensa).map((t) => t.name)).toEqual([
      "crm_list_privacy_requests",
    ]);
  });

  it("company suspended + privacy tool → responds", async () => {
    const r = await call(true, "crm_list_privacy_requests", {});
    expect(r.isError, r.texto).toBe(false);
    expect(JSON.parse(r.texto).pedidos).toHaveLength(1);
    expect(auditSpy).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });

  it("suspended company + any other tool → refused before the tool, audited and counted towards the ceiling", async () => {
    const r = await call(true, "crm_search_contacts", { query: "ana" });
    expect(r.isError).toBe(true);
    expect(r.texto).toMatch(/suspended/i);
    expect(tables, "a tool rodou com a empresa suspensa").toEqual([]);
    expect(ceilingSpy).toHaveBeenCalledOnce();
    expect(auditSpy).toHaveBeenCalledWith(expect.objectContaining({ success: false }));
  });

  it("control: operating company reaches the handler of the other tool", async () => {
    const r = await call(false, "crm_search_contacts", { query: "ana" });
    expect(r.texto).not.toMatch(/suspended/i);
    expect(tables).toContain("contacts");
  });
});
