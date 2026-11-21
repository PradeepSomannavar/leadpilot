import { describe, expect, it, vi, beforeEach } from "vitest";

const inserts: Array<Record<string, unknown>> = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        inserts.push(row);
        return Promise.resolve({ error: null });
      },
    }),
  }),
}));

const { logInvocation } = await import("@/lib/ai/log-invocation");

/** `logInvocation` usa `queueMicrotask`; isto dá o tick para ele rodar. */
async function drenar(): Promise<void> {
  await new Promise((r) => setTimeout(r, 0));
}

const BASE = {
  organization_id: "11111111-1111-4111-8111-111111111111",
  conversation_id: null,
  message_id: null,
  invocation_kind: "sentiment_classify" as const,
  model: "anthropic/claude-haiku-4-5",
  prompt_tokens: 10,
  completion_tokens: 5,
  latency_ms: 42,
  cost_cents: 1,
};

describe("auditoria de invocação de IA sem agente dono", () => {
  beforeEach(() => {
    inserts.length = 0;
  });

  it("agent_id null viaja como null, nunca como string vazia", async () => {
    logInvocation({ ...BASE, agent_id: null });
    await drenar();

    expect(inserts).toHaveLength(1);
    expect(
      inserts[0]!.agent_id,
      'string vazia numa coluna uuid faz o insert falhar em silêncio — foi assim que a tabela ficou vazia numa VPS com tráfego real',
    ).toBeNull();
    expect(inserts[0]!.agent_id).not.toBe("");
  });

  it('string vazia é normalizada para null pela PRÓPRIA função', async () => {
    logInvocation({ ...BASE, agent_id: "" as unknown as null });
    await drenar();
    expect(inserts[0]!.agent_id).toBeNull();
  });

  it("só espaço em branco também vira null", async () => {
    logInvocation({ ...BASE, agent_id: "   " as unknown as null });
    await drenar();
    expect(inserts[0]!.agent_id).toBeNull();
  });

  it("com agente, o id vai inteiro", async () => {
    // Guarda de vacuidade: sem este caso, um `agent_id: null` fixo passaria no
    // teste acima e apagaria a atribuição de custo de toda invocação com dono.
    logInvocation({ ...BASE, agent_id: "22222222-2222-4222-8222-222222222222" });
    await drenar();
    expect(inserts[0]!.agent_id).toBe("22222222-2222-4222-8222-222222222222");
  });

  it("a linha entra mesmo sem agente — é custo pago que precisa aparecer", async () => {
    logInvocation({ ...BASE, agent_id: null, cost_cents: 7 });
    await drenar();
    expect(inserts).toHaveLength(1);
    expect(inserts[0]!.cost_cents).toBe(7);
  });
});
