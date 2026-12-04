import { describe, expect, it, vi } from "vitest";

import { agentHasRepliedInCustomerService } from "./agente-ja-respondeu";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const AGENT = "agente-1";

function dbWith(rows: Array<{ respondeu: boolean }>) {


  return { query: vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows })) };
}

describe("agenteJaRespondeuNoAtendimento", () => {
  it("queries the agent WHO WILL REPLY (CR point 2), not the conversation", async () => {
    const db = dbWith([{ respondeu: true }]);
    await expect(
      agentHasRepliedInCustomerService(db as never, {
        organizationId: ORG,
        conversationId: CONVERSATION,
        agentId: AGENT,
      }),
    ).resolves.toBe(true);
    expect(db.query.mock.calls[0]?.[1]).toEqual([ORG, CONVERSATION, AGENT]);
  });

  it("no agent reply in this conversation means a false anchor and an active filter", async () => {
    const db = dbWith([{ respondeu: false }]);
    await expect(
      agentHasRepliedInCustomerService(db as never, {
        organizationId: ORG,
        conversationId: CONVERSATION,
        agentId: AGENT,
      }),
    ).resolves.toBe(false);
  });

  it("missing row (organization/conversation absent) ⇒ false: fails open, never invents engagement", async () => {
    const db = dbWith([]);
    await expect(
      agentHasRepliedInCustomerService(db as never, {
        organizationId: ORG,
        conversationId: CONVERSATION,
        agentId: AGENT,
      }),
    ).resolves.toBe(false);
  });

  it("queries the AI outbound in the current service episode, not the sticky agent", async () => {
    const db = dbWith([{ respondeu: false }]);
    await agentHasRepliedInCustomerService(db as never, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      agentId: AGENT,
    });
    const sql = String(db.query.mock.calls[0]?.[0] ?? "");
    expect(sql).toMatch(/m\.direction = 'outbound'/);
    expect(sql).toMatch(/m\.sent_via = 'ai'/);
    expect(sql).toMatch(/m\.metadata->>'ai_actor_id' = \$3/);
    expect(sql).toMatch(/m\.status <> 'failed'/);
    expect(sql).toMatch(/c\.service_started_at is null or m\.sent_at >= c\.service_started_at/);
    expect(sql).not.toMatch(/active_ai_agent_id/);
  });
});
