import { EventEmitter } from "node:events";

import { afterEach, describe, expect, it, vi } from "vitest";


vi.mock("ws", async () => {

  const { EventEmitter: Emissor } = await import("node:events");
  class FakeWs extends Emissor {
    static OPEN = 1;
    readyState = 0;
    send = vi.fn();
    close = vi.fn();
    constructor() {
      super();
      lastWs.atual = this;
    }
  }
  return { default: FakeWs };
});
const lastWs = vi.hoisted(() => ({ atual: null as EventEmitter | null }));

import { AudioSocketCallBridge } from "./audioSocketBridge";

function socketOfBrinquedo() {
  const s = new EventEmitter() as EventEmitter & Record<string, unknown>;
  s.setNoDelay = vi.fn();
  s.write = vi.fn();
  s.end = vi.fn();
  s.destroyed = false;
  return s;
}

let bridge: AudioSocketCallBridge | null = null;
afterEach(() => {
  bridge?.close();
  bridge = null;
});

function open() {
  bridge = new AudioSocketCallBridge(socketOfBrinquedo() as never, {
    callId: "call1",
    organizationId: "org1",
    agentInstructions: "",
    voice: "marin",
    voiceSpeed: 1,
    voiceModel: "gpt-realtime",
    onTranscriptTurn: () => {},
    onCallEnded: () => {},
    knowledgeSourceIdsPromise: Promise.resolve([]),
    searchKnowledge: async () => ({ trechos: [] }),
  });
  return { ponte: bridge, ws: lastWs.atual! };
}

describe("voice bridge: session usage", () => {
  it("sums the usage of each response.done", () => {
    const { ponte: bridge, ws } = open();
    const usage = {
      input_tokens: 100,
      output_tokens: 40,
      input_token_details: { audio_tokens: 90, text_tokens: 10, cached_tokens: 0 },
      output_token_details: { audio_tokens: 35, text_tokens: 5 },
    };
    ws.emit("message", Buffer.from(JSON.stringify({ type: "response.done", response: { output: [], usage } })));
    ws.emit("message", Buffer.from(JSON.stringify({ type: "response.done", response: { output: [], usage } })));

    const session = bridge.usoDaSessao();
    expect(session.modelo).toBe("gpt-realtime");
    expect(session.uso.respostas).toBe(2);
    expect(session.uso.entrada).toBe(200);
    expect(session.uso.saida).toBe(80);
    expect(session.uso.saidaAudio).toBe(70);
    expect(session.erro).toBeNull();
  });

  it("refused handshake is saved as a session error", async () => {
    const { ponte: bridge, ws } = open();
    const response = new EventEmitter() as EventEmitter & { statusCode?: number };
    response.statusCode = 401;
    ws.emit("unexpected-response", {}, response);
    response.emit("data", "invalid_api_key");
    response.emit("end");

    expect(bridge.usoDaSessao().erro).toEqual({
      message: "handshake rejeitado: invalid_api_key",
      status: 401,
    });
  });
});
