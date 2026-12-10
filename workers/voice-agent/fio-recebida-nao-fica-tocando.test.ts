import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const fakes = vi.hoisted(() => ({
  tabela: [] as Array<Record<string, unknown>>,
  roteamento: {
    organization_id: "org-do-fio",
    routing_mode: "ai",
    default_ai_agent_id: null,
    fallback_user_id: null,
  },
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      insert: (row: Row) => {
        const recorded = { id: `chamada-${fakes.tabela.length + 1}`, ...row };
        fakes.tabela.push(recorded);
        const result = { data: recorded, error: null };
        return {
          select: () => ({ single: async () => result }),
          then: (ok: (r: unknown) => unknown) => Promise.resolve(result).then(ok),
        };
      },
      update: (change: Row) => {
        const filters: Array<(l: Row) => boolean> = [];
        const query = {
          in: (col: string, values: unknown[]) => {
            filters.push((l) => values.includes(l[col]));
            return query;
          },
          eq: (col: string, value: unknown) => {
            filters.push((l) => l[col] === value);
            return query;
          },
          select: () => query,
          maybeSingle: async () => {
            const target = fakes.tabela.filter((l) => filters.every((f) => f(l)));
            for (const l of target) Object.assign(l, change);
            return { data: target[0] ? { id: target[0].id } : null, error: null };
          },
        };
        return query;
      },
    }),
    rpc: () => ({ single: async () => ({ data: fakes.roteamento, error: null }) }),
  }),
}));

vi.mock("@/lib/voip/ariClient", () => ({
  connectAriEvents: () => undefined,
  hangupChannel: async () => undefined,
  setChannelVariable: async () => undefined,
  continueDialplan: async () => undefined,
}));

vi.mock("@/lib/voip/resolve-caller", () => ({
  resolveOrCreateCallerContact: async () => ({ id: "contato-do-fio", is_blocked: false }),
}));
vi.mock("@/lib/leads/nascimento-do-lead", () => ({
  ensureConversationLead: async () => ({ criado: false, motivo: "ja_existe" }),
}));
vi.mock("@/lib/ai/agents", () => ({ getActiveVoiceAgent: async () => null }));
vi.mock("@/lib/ai/knowledge/search", () => ({
  searchKnowledge: async () => ({ trechos: [] }),
  resolveAgentKnowledgeCollection: async () => [],
}));
vi.mock("@/lib/organization/operante", () => ({ isOperating: () => true }));

import { handleChannelDestroyed, handleStasisStart } from "./index";

/** The format Asterisk actually uses in the inbound `channel.id`. */
const CHANNEL_NATIVE = "1789081888.5";

beforeEach(() => {
  fakes.tabela = [];
});

describe("wire: the received one that falls before the AI does not keep ringing", () => {
  it("the native channel's ChannelDestroyed terminates the line that StasisStart recorded", async () => {
    await handleStasisStart({
      type: "StasisStart",
      channel: {
        id: CHANNEL_NATIVE,
        dialplan: { exten: "552731912377" },
        caller: { number: "27992759009" },
      },
    } as never);
    expect(fakes.tabela).toHaveLength(1);
    expect(fakes.tabela[0]).toMatchObject({ direction: "inbound", status: "ringing" });

    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      await handleChannelDestroyed({
        type: "ChannelDestroyed",
        channel: { id: CHANNEL_NATIVE },
        cause_txt: "Normal Clearing",
      } as never);
    } finally {
      info.mockRestore();
    }

    expect(fakes.tabela[0]).toMatchObject({ status: "ended", end_reason: "timeout" });
    expect(typeof fakes.tabela[0]!.ended_at).toBe("string");
  });

  it("the event (the channel id is asterisk_channel_id) continues to be closed", async () => {
    const channelOfDone = "7aba2d23-3b56-494f-a486-952cb4a0071d";
    fakes.tabela.push({
      id: "feita",
      direction: "outbound",
      status: "ringing",
      asterisk_channel_id: channelOfDone,
    });
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      await handleChannelDestroyed({
        type: "ChannelDestroyed",
        channel: { id: channelOfDone },
      } as never);
    } finally {
      info.mockRestore();
    }
    expect(fakes.tabela[0]).toMatchObject({ status: "ended", end_reason: "timeout" });
  });

  it("the received one that the AI answered (connected) does not become a 'timeout' when the channel disappears", async () => {
    await handleStasisStart({
      type: "StasisStart",
      channel: {
        id: CHANNEL_NATIVE,
        dialplan: { exten: "552731912377" },
        caller: { number: "27992759009" },
      },
    } as never);
    fakes.tabela[0]!.status = "connected";
    await handleChannelDestroyed({
      type: "ChannelDestroyed",
      channel: { id: CHANNEL_NATIVE },
    } as never);
    expect(fakes.tabela[0]).toMatchObject({ status: "connected" });
    expect(fakes.tabela[0]!.end_reason).toBeUndefined();
  });

  it("the OTHER connection channel does not terminate this", async () => {
    await handleStasisStart({
      type: "StasisStart",
      channel: {
        id: CHANNEL_NATIVE,
        dialplan: { exten: "552731912377" },
        caller: { number: "27992759009" },
      },
    } as never);
    await handleChannelDestroyed({
      type: "ChannelDestroyed",
      channel: { id: "1789081888.6" },
    } as never);
    expect(fakes.tabela[0]).toMatchObject({ status: "ringing" });
  });
});
