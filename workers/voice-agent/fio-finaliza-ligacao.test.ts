import { EventEmitter } from "node:events";

import { beforeEach, describe, expect, it, vi } from "vitest";

const fakes = vi.hoisted(() => ({
  aoEncerrar: null as null | (() => Promise<void> | void),
  registradas: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const query = {
        select: () => query,
        update: () => query,
        eq: () => query,
        in: () => query,
        single: async () => ({
          data: { id: "chamada-1", organization_id: "org-1", contact_id: "contato-1" },
          error: null,
        }),
        maybeSingle: async () => ({ data: { status: "active" }, error: null }),
        then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: [{ id: "chamada-1" }], error: null }).then(ok),
      };
      void table;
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
  getActiveVoiceAgent: async () => ({ id: "agente-1", systemPrompt: "", voice: "alloy", apiKey: "k" }),
}));
vi.mock("@/lib/ai/knowledge/busca", () => ({
  buscarConhecimento: async () => ({ trechos: [] }),
  resolverAcervoDoAgente: async () => [],
}));
vi.mock("@/lib/organizacao/operante", () => ({ ehOperante: () => true }));
vi.mock("@/lib/ai/usage/registrar-chamada", () => ({
  registrarChamadaDeIa: async (admin: unknown, row: Record<string, unknown>) => {
    fakes.registradas.push(row);
  },
}));
vi.mock("./audioSocketBridge", () => ({
  AudioSocketCallBridge: class {
    constructor(socketLocal: unknown, ctx: { onCallEnded: () => Promise<void> | void }) {
      fakes.aoEncerrar = ctx.onCallEnded;
    }
    usoDaSessao() {
      return {
        modelo: "gpt-realtime",
        uso: {
          respostas: 1, entrada: 250, saida: 80,
          entradaAudio: 200, entradaTexto: 50, entradaCache: 0, saidaAudio: 70, saidaTexto: 10,
        },
        erro: null,
      };
    }
  },
}));

import { handleAudioSocketConnection } from "./index";

beforeEach(() => {
  fakes.aoEncerrar = null;
  fakes.registradas = [];
});

describe("finalizeAudioSocketCall records call usage", () => {
  it("the end of the call writes ONE line to llm_calls, with the tokens and zero cost", async () => {
    const socket = new EventEmitter() as EventEmitter & { end: () => void };
    socket.end = vi.fn();
    await handleAudioSocketConnection(socket as never, "uuid-1", Buffer.alloc(0));
    expect(fakes.aoEncerrar).not.toBeNull();

    await fakes.aoEncerrar!();

    expect(fakes.registradas).toHaveLength(1);
    expect(fakes.registradas[0]).toMatchObject({
      organization_id: "org-1",
      model: "gpt-realtime",
      input_tokens: 250,
      output_tokens: 80,
      cost_cents: null,
    });
  });
});
