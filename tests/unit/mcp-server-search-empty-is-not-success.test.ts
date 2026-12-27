import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const auditSpy = vi.fn();
vi.mock("@/lib/mcp/audit", () => ({ auditMcpToolCall: (e: unknown) => auditSpy(e) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

const answer = vi.hoisted(() => ({ atual: { produtos: [] as unknown[] } as unknown }));
vi.mock("@/lib/mcp/tools", () => ({
  allTools: [
    {
      name: "busca_de_mentira",
      description: "busca",
      inputSchema: { termo: z.string() },
      requiresRole: "viewer",
      requiresScope: "mcp:read",
      motivoDoVazio: (r: unknown) =>
        (r as { produtos: unknown[] }).produtos.length === 0 ? "nenhum produto casou o termo" : null,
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
      scopes: ["mcp:read"],
    },
    "req-1",
  );
  const [customer, serverLocal] = InMemoryTransport.createLinkedPair();
  await server.connect(serverLocal);
  const client = new Client({ name: "teste", version: "0.0.0" });
  await client.connect(customer);
  await client.callTool({ name: "busca_de_mentira", arguments: { termo: "iphone" } });
  await client.close();
}

beforeEach(() => auditSpy.mockClear());

describe("public MCP server — empty search is not successful (#484)", () => {
  it("declared void is audited as success:false, with the reason", async () => {
    answer.atual = { produtos: [] };
    await call();
    expect(auditSpy).toHaveBeenCalledOnce();
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        desfecho: "sem_resultado",
        motivo: "nenhum produto casou o termo",
        resultBytes: Buffer.byteLength(JSON.stringify({ produtos: [] }), "utf8"),
      }),
    );
  });

  it("with finding, follows success:true and without outcome (control)", async () => {
    answer.atual = { produtos: [{ id: "p1" }] };
    await call();
    expect(auditSpy).toHaveBeenCalledOnce();


    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        resultBytes: Buffer.byteLength(JSON.stringify({ produtos: [{ id: "p1" }] }), "utf8"),
      }),
    );
    expect(auditSpy.mock.lastCall?.[0]).not.toHaveProperty("desfecho");
  });

  it("error in the tool is audited without resultBytes: there was no response to measure", async () => {
    answer.atual = new Error("banco caiu");
    await call();
    expect(auditSpy).toHaveBeenCalledOnce();
    expect(auditSpy).toHaveBeenCalledWith(expect.objectContaining({ success: false, errorMessage: "banco caiu" }));
    expect(auditSpy.mock.lastCall?.[0]).not.toHaveProperty("resultBytes");
  });
});
