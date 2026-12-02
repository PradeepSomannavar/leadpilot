import { EventEmitter } from "node:events";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fakes = vi.hoisted(() => ({
  ultimoWs: null as (EventEmitter & { send: ReturnType<typeof vi.fn>; readyState: number }) | null,
  direcao: "inbound" as string,
}));


vi.mock("ws", async () => {
  const { EventEmitter: Emissor } = await import("node:events");
  class FakeWs extends Emissor {
    static OPEN = 1;
    readyState = 1;
    send = vi.fn();
    close = vi.fn();
    constructor() {
      super();
      fakes.ultimoWs = this as never;
    }
  }
  return { default: FakeWs };
});

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const query = {
        select: () => query,
        update: () => query,
        eq: () => query,
        in: () => query,
        single: async () => ({
          data: {
            id: "chamada-1",
            organization_id: "org-1",
            contact_id: "contato-1",
            direction: fakes.direcao,
          },
          error: null,
        }),
        maybeSingle: async () => ({ data: { status: "active" }, error: null }),
        then: (ok: (r: unknown) => unknown) =>
          Promise.resolve({ data: [{ id: "chamada-1" }], error: null }).then(ok),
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
  getActiveVoiceAgent: async () => ({
    id: "agente-1",
    systemPrompt: "Você é a Ana, da Clínica Exemplo.",
    voice: "marin",
    voiceSpeed: 1,
    apiKey: "k",
  }),
}));
vi.mock("@/lib/ai/knowledge/busca", () => ({
  buscarConhecimento: async () => ({ trechos: [] }),
  resolverAcervoDoAgente: async () => [],
}));
vi.mock("@/lib/organizacao/operante", () => ({ ehOperante: () => true }));
vi.mock("@/lib/ai/usage/registrar-chamada", () => ({
  registrarChamadaDeIa: async () => undefined,
}));

import { AudioSocketCallBridge } from "./audioSocketBridge";
import { handleAudioSocketConnection } from "./index";

function socketOfBrinquedo() {
  const s = new EventEmitter() as EventEmitter & Record<string, unknown>;
  s.setNoDelay = vi.fn();
  s.write = vi.fn();
  s.end = vi.fn();
  s.destroy = vi.fn();
  s.destroyed = false;
  return s;
}


function sent(): string[] {
  return fakes.ultimoWs!.send.mock.calls.map(
    (c) => (JSON.parse(c[0] as string) as { type: string }).type,
  );
}


async function openSession() {
  fakes.ultimoWs!.emit("open");
  await vi.waitFor(() => expect(sent()).toContain("session.update"));
  await new Promise((r) => setTimeout(r, 0));
}

let bridge: AudioSocketCallBridge | null = null;
afterEach(() => {
  bridge?.close();
  bridge = null;
});
beforeEach(() => {
  fakes.ultimoWs = null;
  fakes.direcao = "inbound";
});

function openBridge(speechFirst: boolean | undefined) {
  const socket = socketOfBrinquedo();
  bridge = new AudioSocketCallBridge(socket as never, {
    callId: "call1",
    organizationId: "org1",
    agentInstructions: "Você é a Ana.",
    voice: "marin",
    voiceSpeed: 1,
    voiceModel: "gpt-realtime",
    onTranscriptTurn: () => {},
    onCallEnded: () => {},
    knowledgeSourceIdsPromise: Promise.resolve([]),
    searchKnowledge: async () => ({ trechos: [] }),
    ...(speechFirst === undefined ? {} : { falaPrimeiro: speechFirst }),
  });
  return socket;
}

describe("voice bridge: who speaks first", () => {
  it("incoming call: the AI opens the conversation right after session.update, before the accumulated audio", async () => {
    const socket = openBridge(true);

    const frame = Buffer.concat([Buffer.from([0x10, 0x01, 0x40]), Buffer.alloc(320)]);
    socket.emit("data", frame);

    await openSession();

    expect(sent()).toEqual(["session.update", "response.create", "input_audio_buffer.append"]);
    const session = JSON.parse(fakes.ultimoWs!.send.mock.calls[0]![0] as string) as {
      session: { instructions: string };
    };
    expect(session.session.instructions).toMatch(/^Você é a Ana\./);
    expect(session.session.instructions).toContain("Speak first");
  });

  it("speechlessFirst: wait for the client, no response.create or opening instruction", async () => {
    openBridge(undefined);
    await openSession();

    expect(sent()).toEqual(["session.update"]);
    const session = JSON.parse(fakes.ultimoWs!.send.mock.calls[0]![0] as string) as {
      session: { instructions: string };
    };
    expect(session.session.instructions).not.toContain("Speak first");
  });
});

describe("the wire: the call direction decides", () => {
  async function connect() {
    const socket = socketOfBrinquedo();
    await handleAudioSocketConnection(socket as never, "uuid-1", Buffer.alloc(0));
    await openSession();
    return sent();
  }

  it("inbound: AI opens the conversation", async () => {
    fakes.direcao = "inbound";
    expect(await connect()).toContain("response.create");
  });

  it('outbound: wait for "hello" from the person answering the phone', async () => {
    fakes.direcao = "outbound";
    expect(await connect()).not.toContain("response.create");
  });
});
