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

describe("AI invocation audit without proprietary agent", () => {
  beforeEach(() => {
    inserts.length = 0;
  });

  it("agent_id null travels as null, never as empty string", async () => {
    logInvocation({ ...BASE, agent_id: null });
    await drenar();

    expect(inserts).toHaveLength(1);
    expect(
      inserts[0]!.agent_id,
      'string vazia numa coluna uuid faz o insert falhar em silêncio — foi assim que a tabela ficou vazia numa VPS com tráfego real',
    ).toBeNull();
    expect(inserts[0]!.agent_id).not.toBe("");
  });

  it('empty string is normalized to null by the function ITSELF', async () => {
    logInvocation({ ...BASE, agent_id: "" as unknown as null });
    await drenar();
    expect(inserts[0]!.agent_id).toBeNull();
  });

  it("only white space also becomes null", async () => {
    logInvocation({ ...BASE, agent_id: "   " as unknown as null });
    await drenar();
    expect(inserts[0]!.agent_id).toBeNull();
  });

  it("with agent, the id goes in its entirety", async () => {


    logInvocation({ ...BASE, agent_id: "22222222-2222-4222-8222-222222222222" });
    await drenar();
    expect(inserts[0]!.agent_id).toBe("22222222-2222-4222-8222-222222222222");
  });

  it("the line comes in even without an agent — it is a paid cost that needs to appear", async () => {
    logInvocation({ ...BASE, agent_id: null, cost_cents: 7 });
    await drenar();
    expect(inserts).toHaveLength(1);
    expect(inserts[0]!.cost_cents).toBe(7);
  });
});
