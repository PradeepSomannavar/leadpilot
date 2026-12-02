import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const auditSpy = vi.fn();
vi.mock("@/lib/mcp/audit", () => ({ auditMcpToolCall: (e: unknown) => auditSpy(e) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

const answer = vi.hoisted(() => ({ atual: {} as unknown }));
vi.mock("@/lib/mcp/tools", () => ({
  allTools: [
    {
      name: "crm_create_lead",
      description: "cria negócio",
      inputSchema: { pipeline_id: z.string().uuid() },
      category: "write",
      requiresRole: "agent",
      requiresScope: "mcp:write",
      handler: async () => {
        if (answer.atual instanceof Error) throw answer.atual;
        return answer.atual;
      },
    },
  ],
}));

const { createMcpServer } = await import("@/lib/mcp/server");

async function call() {
  const server = createMcpServer(
    {
      organizationId: "00000000-0000-4000-8000-000000000001",
      role: "admin",
      actor: { type: "user", id: "00000000-0000-4000-8000-000000000002" },
      apiTokenId: "tok",
      scopes: ["mcp:write"],
    },
    "req-1",
  );
  const [customer, serverLocal] = InMemoryTransport.createLinkedPair();
  await server.connect(serverLocal);
  const client = new Client({ name: "teste", version: "0.0.0" });
  await client.connect(customer);
  await client.callTool({
    name: "crm_create_lead",
    arguments: { pipeline_id: "00000000-0000-4000-8000-000000000009" },
  });
  await client.close();
}

beforeEach(() => auditSpy.mockClear());

describe("public MCP server - refuse no effect not success (#4343)", () => {
  it("`{ erro: 'sem_destino', mensagem }` is audited as success:false, with the code", async () => {
    answer.atual = {
      erro: "sem_destino",
      mensagem: "esta receita não aponta para nenhum funil — nenhum negócio foi criado.",
    };
    await call();

    expect(auditSpy).toHaveBeenCalledOnce();
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        errorMessage: expect.stringContaining("sem_destino"),
        desfecho: "recusa",
        motivo: "sem_destino",
      }),
    );
  });

  it("POSITIVE CONTROL: created business continues success:true and without refusal outcome", async () => {
    answer.atual = { lead: { id: "33333333-3333-4333-8333-333333333333" } };
    await call();

    expect(auditSpy).toHaveBeenCalledOnce();
    expect(auditSpy).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    expect(auditSpy.mock.lastCall?.[0]).not.toHaveProperty("desfecho");
  });
});
