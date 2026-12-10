import { beforeEach, describe, expect, it, vi } from "vitest";

const fakes = vi.hoisted(() => ({
  inseridas: [] as Array<Record<string, unknown>>,
  contato: null as null | { id: string; is_blocked: boolean } | Error,
  roteamento: {
    organization_id: "org-do-fio",
    routing_mode: "ai",
    default_ai_agent_id: null,
    fallback_user_id: null,
  },
  hangup: vi.fn<(...a: Array<unknown>) => unknown>(),
  setVar: vi.fn<(...a: Array<unknown>) => unknown>(),
  continuar: vi.fn<(...a: Array<unknown>) => unknown>(),
  garantir: vi.fn<(...a: Array<unknown>) => unknown>(async () => ({ criado: false, motivo: "ja_existe" })),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      insert: (row: Record<string, unknown>) => {
        fakes.inseridas.push(row);
        const result = { data: { id: "chamada-do-fio" }, error: null };
        return {
          select: () => ({ single: async () => result }),
          then: (ok: (r: unknown) => unknown) => Promise.resolve(result).then(ok),
        };
      },
    }),
    rpc: () => ({ single: async () => ({ data: fakes.roteamento, error: null }) }),
  }),
}));

vi.mock("@/lib/voip/ariClient", () => ({
  connectAriEvents: () => undefined,
  hangupChannel: (...args: Array<unknown>) => fakes.hangup(...args),
  setChannelVariable: (...args: Array<unknown>) => fakes.setVar(...args),
  continueDialplan: (...args: Array<unknown>) => fakes.continuar(...args),
}));

vi.mock("@/lib/voip/resolve-caller", () => ({
  resolveOrCreateCallerContact: async () => {
    if (fakes.contato instanceof Error) throw fakes.contato;
    return fakes.contato;
  },
}));

vi.mock("@/lib/leads/nascimento-do-lead", () => ({
  ensureConversationLead: (...args: Array<unknown>) => fakes.garantir(...args),
}));

vi.mock("@/lib/ai/agents", () => ({ getActiveVoiceAgent: async () => null }));
vi.mock("@/lib/ai/knowledge/search", () => ({
  searchKnowledge: async () => ({ trechos: [] }),
  resolveAgentKnowledgeCollection: async () => [],
}));
vi.mock("@/lib/organization/operante", () => ({ isOperating: () => true }));

import { handleStasisStart } from "./index";

function eventOfEntry(number: string) {
  return {
    type: "StasisStart",
    channel: { id: "canal-do-fio", dialplan: { exten: "5511999999999" }, caller: { number: number } },
  };
}

beforeEach(() => {
  fakes.inseridas = [];
  fakes.contato = null;
  vi.clearAllMocks();
  fakes.garantir.mockResolvedValue({ criado: false, motivo: "ja_existe" });
});

describe("wire of refusal from blocked", () => {
  it('blocked turns off ONCE, no business, no AI, and records as Canceled', async () => {
    fakes.contato = { id: "contato-bloq", is_blocked: true };
    await handleStasisStart(eventOfEntry("+5532984793302"));
    expect(fakes.hangup).toHaveBeenCalledTimes(1);
    expect(fakes.continuar).not.toHaveBeenCalled();
    expect(fakes.garantir).not.toHaveBeenCalled();
    expect(fakes.inseridas).toHaveLength(1);
    const row = fakes.inseridas[0]!;
    expect(row).toMatchObject({
      status: "ended",
      end_reason: "contact_blocked",
      answered_at: null,
      contact_id: "contato-bloq",
    });
    expect(typeof row.ended_at).toBe("string");
  });

  it("not blocked remains exactly the same as today", async () => {
    fakes.contato = { id: "contato-ok", is_blocked: false };
    await handleStasisStart(eventOfEntry("+5532984793302"));
    expect(fakes.hangup).not.toHaveBeenCalled();
    expect(fakes.continuar).toHaveBeenCalledTimes(1);
    expect(fakes.garantir).toHaveBeenCalledTimes(1);
    expect(fakes.inseridas[0]).toMatchObject({ status: "ringing", contact_id: "contato-ok" });
  });

  it("failure to resolve contact follow + log (fail-open, never refuses in the dark)", async () => {
    fakes.contato = new Error("banco fora do ar");
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await handleStasisStart(eventOfEntry("+5532984793302"));


      expect(error).toHaveBeenCalledTimes(1);
      expect(fakes.hangup).not.toHaveBeenCalled();
      expect(fakes.continuar).toHaveBeenCalledTimes(1);
    } finally {
      error.mockRestore();
    }
    expect(fakes.inseridas[0]).toMatchObject({ status: "ringing", contact_id: null });
  });
});
