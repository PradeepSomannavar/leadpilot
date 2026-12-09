import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

const fakes = vi.hoisted(() => ({
  linha: { status: "ringing", end_reason: null as string | null } as Record<string, unknown>,
}));

vi.mock("ws", async () => {
  const { EventEmitter: E } = await import("node:events");
  class FakeWs extends E {
    static OPEN = 1;
    readyState = 1;
    send = vi.fn();
    close = vi.fn();
  }
  return { default: FakeWs };
});
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      let change: Record<string, unknown> | null = null;
      const query: Record<string, unknown> = {
        select: () => query,
        update: (m: Record<string, unknown>) => {
          change = m;
          return query;
        },
        eq: () => query,
        in: (column: string, values: unknown[]) => {
          if (change && !values.includes(fakes.linha.status)) change = null;
          return query;
        },
        single: async () => ({
          data: { id: "chamada-1", organization_id: "org-1", contact_id: null, direction: "inbound", ...fakes.linha },
          error: null,
        }),
        maybeSingle: async () => ({ data: { status: "active" }, error: null }),
        then: (ok: (r: unknown) => unknown) => {
          const recorded = change !== null;
          if (change) Object.assign(fakes.linha, change);
          return Promise.resolve({ data: recorded ? [{ id: "chamada-1" }] : [], error: null }).then(ok);
        },
      };
      return query;
    },
  }),
}));
vi.mock("@/lib/voip/ariClient", () => ({
  connectAriEvents: () => undefined,
  hangupChannel: () => undefined,
  setChannelVariable: () => undefined,
  continueDialplan: () => undefined,
}));
vi.mock("@/lib/ai/agents", () => ({
  getActiveVoiceAgent: async () => {

    Object.assign(fakes.linha, { status: "ended", end_reason: "declined" });
    return { id: "agente-1", systemPrompt: "x", voice: "marin", voiceSpeed: 1, apiKey: "k" };
  },
}));
vi.mock("@/lib/ai/knowledge/busca", () => ({
  searchKnowledge: async () => ({ trechos: [] }),
  resolveAgentKnowledgeCollection: async () => [],
}));
vi.mock("@/lib/organization/operante", () => ({ isOperating: () => true }));
vi.mock("@/lib/ai/usage/registrar-chamada", () => ({ recordAiCall: async () => undefined }));

import { handleAudioSocketConnection } from "./index";

describe("refusal that arrives during service", () => {
  it("the rejected line remains rejected and the worker hangs up", async () => {
    const socket = new EventEmitter() as EventEmitter & Record<string, unknown>;
    Object.assign(socket, { setNoDelay: vi.fn(), write: vi.fn(), end: vi.fn(), destroy: vi.fn(), destroyed: false });

    await handleAudioSocketConnection(socket as never, "uuid-1", Buffer.alloc(0));

    expect(fakes.linha).toMatchObject({ status: "ended", end_reason: "declined" });
    expect(fakes.linha).not.toHaveProperty("handled_by");
    expect(socket.end).toHaveBeenCalled();
    socket.emit("close");
  });
});
