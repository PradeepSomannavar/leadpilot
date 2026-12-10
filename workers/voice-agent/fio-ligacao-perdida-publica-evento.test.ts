import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const fakes = vi.hoisted(() => ({
  chamadas: [] as Row[],
  eventos: [] as Row[],
  roteamento: {
    organization_id: "org-do-fio",
    routing_mode: "ai",
    default_ai_agent_id: null,
    fallback_user_id: null,
  },
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "event_log") {
        return {
          insert: async (row: Row) => {
            fakes.eventos.push(row);
            return { data: null, error: null };
          },
        };
      }
      return {
        insert: (row: Row) => {
          const recorded = { id: `chamada-${fakes.chamadas.length + 1}`, ...row };
          fakes.chamadas.push(recorded);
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
              const target = fakes.chamadas.filter((l) => filters.every((f) => f(l)));
              for (const l of target) Object.assign(l, change);
              return { data: target[0] ? { ...target[0] } : null, error: null };
            },
          };
          return query;
        },
      };
    },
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

const CHANNEL_NATIVE = "1789081888.5";
const PHONE_OF_WHO_LEAGUE = "27992759009";

beforeEach(() => {
  fakes.chamadas = [];
  fakes.eventos = [];
});

async function receivedTocando() {
  await handleStasisStart({
    type: "StasisStart",
    channel: {
      id: CHANNEL_NATIVE,
      dialplan: { exten: "552731912377" },
      caller: { number: PHONE_OF_WHO_LEAGUE },
    },
  } as never);
}

describe("wire: a call received without answer becomes an event", () => {
  it("ChannelDestroyed of incoming ringing publishes voice_call.missed with contact and number", async () => {
    await receivedTocando();
    expect(fakes.chamadas).toHaveLength(1);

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

    expect(fakes.chamadas[0]).toMatchObject({ status: "ended", end_reason: "timeout" });
    expect(fakes.eventos).toHaveLength(1);
    expect(fakes.eventos[0]).toMatchObject({
      organization_id: "org-do-fio",
      event_type: "voice_call.missed",


      entity_kind: "contact",
      entity_id: "contato-do-fio",
    });
    expect(fakes.eventos[0]!.payload).toMatchObject({
      contact_id: "contato-do-fio",
      call_id: "chamada-1",
      peer_phone: PHONE_OF_WHO_LEAGUE,
    });
  });

  it("CONTROL: the received ATTENDED does not publish the event", async () => {
    await receivedTocando();
    fakes.chamadas[0]!.status = "connected";

    await handleChannelDestroyed({
      type: "ChannelDestroyed",
      channel: { id: CHANNEL_NATIVE },
    } as never);

    expect(fakes.chamadas[0]).toMatchObject({ status: "connected" });
    expect(fakes.eventos).toHaveLength(0);
  });

  it("CONTROL: the DONE connection that rings and drops is not 'lost' and does not publish", async () => {
    const channelOfDone = "7aba2d23-3b56-494f-a486-952cb4a0071d";
    fakes.chamadas.push({
      id: "feita",
      organization_id: "org-do-fio",
      direction: "outbound",
      status: "ringing",
      peer_phone: "27999998888",
      contact_id: "contato-da-feita",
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

    expect(fakes.chamadas[0]).toMatchObject({ status: "ended", end_reason: "timeout" });
    expect(fakes.eventos).toHaveLength(0);
  });

  it("call that was already closed (refusal via screen) does not publish again", async () => {
    await receivedTocando();
    fakes.chamadas[0]!.status = "ended";
    fakes.chamadas[0]!.end_reason = "declined_by_user";

    await handleChannelDestroyed({
      type: "ChannelDestroyed",
      channel: { id: CHANNEL_NATIVE },
    } as never);

    expect(fakes.eventos).toHaveLength(0);
  });
});
