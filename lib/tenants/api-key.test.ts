import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { tabela: string; metodo: string; args: unknown[] };

const h = vi.hoisted(() => ({
  chamadas: [] as Call[],
  anteriores: { data: [] as { id: string }[] | null, error: null as { message: string } | null },
  revogadas: { data: [] as { id: string }[] | null, error: null as { message: string } | null },
  auditadas: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/audit", () => ({
  audit: (row: Record<string, unknown>) => {
    h.auditadas.push(row);
  },
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      let mode: "busca" | "revogacao" | "insercao" = "busca";
      const chain: Record<string, unknown> = {};
      const registers =
        (method: string) =>
        (...args: unknown[]) => {
          h.chamadas.push({ tabela: table, metodo: method, args });
          if (method === "update") mode = "revogacao";
          if (method === "insert") mode = "insercao";
          return chain;
        };
      for (const m of ["select", "eq", "is", "in", "contains", "update", "insert"]) {
        chain[m] = registers(m);
      }
      chain.single = async () => ({ data: { id: "tok-novo" }, error: null });
      chain.then = (ok: (v: unknown) => unknown) =>
        ok(mode === "revogacao" ? h.revogadas : mode === "busca" ? h.anteriores : { data: null, error: null });
      return chain;
    },
  }),
}));

const { rotateIntegrationApiKey } = await import("./api-key");
const { deriveActor } = await import("@/lib/mcp/auth");

const ENTRY = {
  organizationId: "org-1",
  createdBy: "user-1",
  integrationScope: "integration:clinicfx",
  name: "clinicfx (integração)",
  requestId: "req-1",
};

const insertedItems = () =>
  h.chamadas.filter((c) => c.tabela === "api_tokens" && c.metodo === "insert");
const auditedRevocations = () =>
  h.auditadas.filter((a) => a.action === "token.revoked").map((a) => a.resourceId);

beforeEach(() => {
  h.chamadas = [];
  h.auditadas = [];
  h.anteriores = { data: [], error: null };
  h.revogadas = { data: [], error: null };
});

describe("The key grants exactly its promised access", () => {
  it("Starts with mcp:read, mcp:write and agent role, nothing more", async () => {
    await rotateIntegrationApiKey(ENTRY);
    const [insertion] = insertedItems();
    const scopes = (insertion?.args[0] as { scopes: string[] }).scopes;
    expect(scopes).toEqual(["mcp:read", "mcp:write", "role:agent", "integration:clinicfx"]);
  });

  it("NOT an AI agent: integration keys have no actor: scopes", async () => {
    await rotateIntegrationApiKey(ENTRY);
    const scopes = (insertedItems()[0]?.args[0] as { scopes: string[] }).scopes;
    expect(scopes.filter((s) => s.startsWith("actor:"))).toEqual([]);
    expect(deriveActor(scopes, "tok-novo")).toEqual({
      type: "api_token",
      id: "tok-novo",
      role: "agent",
    });
  });
});

describe("The old key stops working or audit must not claim revocation", () => {
  it("Old-key lookup uses jsonb scopes, not array literals", async () => {
    await rotateIntegrationApiKey(ENTRY);
    const search = h.chamadas.find((c) => c.metodo === "contains");
    expect(search?.args).toEqual(["scopes", JSON.stringify(["integration:clinicfx"])]);
  });

  it("Revokes only live keys and audits ONLY returned rows", async () => {
    h.anteriores = { data: [{ id: "tok-a" }, { id: "tok-b" }], error: null };
    h.revogadas = { data: [{ id: "tok-a" }], error: null };

    await rotateIntegrationApiKey(ENTRY);

    const afterOfUpdate = h.chamadas.slice(h.chamadas.findIndex((c) => c.metodo === "update"));
    expect(afterOfUpdate.some((c) => c.metodo === "is" && c.args[0] === "revoked_at")).toBe(true);
    expect(afterOfUpdate.some((c) => c.metodo === "select")).toBe(true);
    expect(auditedRevocations()).toEqual(["tok-a"]);
  });

  it("Failed revocation issues no new key or revocation audit", async () => {
    h.anteriores = { data: [{ id: "tok-a" }], error: null };
    h.revogadas = { data: null, error: { message: "timeout do pooler" } };

    await expect(rotateIntegrationApiKey(ENTRY)).rejects.toThrow(/revoking the previous key failed/);
    expect(auditedRevocations()).toEqual([]);
    expect(insertedItems()).toEqual([]);
  });

  it("Failed old-key lookup is NOT absence", async () => {
    h.anteriores = { data: null, error: { message: "PostgREST fora" } };

    await expect(rotateIntegrationApiKey(ENTRY)).rejects.toThrow(/looking up the previous key failed/);
    expect(insertedItems()).toEqual([]);
  });

  it("Audit actor is the machine with owner in metadata", async () => {
    await rotateIntegrationApiKey(ENTRY);
    const created = h.auditadas.find((a) => a.action === "token.created");
    expect(created?.actorUserId).toBeNull();
    expect(created?.requestId).toBe("req-1");
    expect((created?.metadata as { owner_user_id: string }).owner_user_id).toBe("user-1");
  });
});
