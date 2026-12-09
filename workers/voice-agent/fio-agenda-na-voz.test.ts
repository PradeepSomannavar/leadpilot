import { EventEmitter } from "node:events";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fakes = vi.hoisted(() => ({
  ultimoWs: null as (EventEmitter & { send: ReturnType<typeof vi.fn>; readyState: number }) | null,
  agendaNaLigacao: false,
}));



vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const query = {
        select: () => query,
        update: () => query,
        eq: () => query,
        in: () => query,
        single: async () => ({
          data: { id: "chamada-1", organization_id: "org-1", contact_id: "contato-1", direction: "inbound" },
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
    systemPrompt: "Você é a Ana.",
    voice: "marin",
    voiceSpeed: 1,
    apiKey: "k",
    agendaNaLigacao: fakes.agendaNaLigacao,
  }),
}));
vi.mock("@/lib/ai/knowledge/busca", () => ({
  searchKnowledge: async () => ({ trechos: [] }),
  resolveAgentKnowledgeCollection: async () => [],
}));
vi.mock("@/lib/organization/operante", () => ({ isOperating: () => true }));
vi.mock("@/lib/ai/usage/registrar-chamada", () => ({
  recordAiCall: async () => undefined,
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

import type { VoiceCalendar, VoicePreparation } from "./agenda-da-voz";
import { AudioSocketCallBridge } from "./audioSocketBridge";
import { handleAudioSocketConnection } from "./index";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function socketOfBrinquedo() {
  const s = new EventEmitter() as EventEmitter & Record<string, unknown>;
  s.setNoDelay = vi.fn();
  s.write = vi.fn();
  s.end = vi.fn();
  s.destroy = vi.fn();
  s.destroyed = false;
  return s;
}


function calendarFalse() {
  return {
    listarTipos: vi.fn(async () => "Os atendimentos são: Consulta inicial, 30 minutos e Retorno, 15 minutos."),
    horariosLivres: vi.fn(
      async () => "Tenho segunda-feira, 10 novembro, at 14 horas e terça-feira, 11 novembro, at 9 horas.",
    ),
    listarCompromissos: vi.fn(async () => "You have Consulta inicial on segunda-feira, 10 novembro, at 14 horas."),
    preparar: vi.fn(
      async (argsLocal?: unknown): Promise<VoicePreparation> => ({
        operacao: "marcar",
        args: { event_type_slug: "consulta-inicial", starts_at: "2026-11-10T17:00:00.000Z" },
        resumo: "Consulta inicial, segunda-feira, 10 novembro, at 14 horas.",
      }),
    ),
    executar: vi.fn(async () => "Pronto: marquei segunda-feira, 10 novembro, at 14 horas."),
  };
}


function sent(): string[] {
  return fakes.ultimoWs!.send.mock.calls.map(
    (c) => (JSON.parse(c[0] as string) as { type: string }).type,
  );
}

function session(): { instructions: string; tools: Array<{ name: string }> } {
  const bruto = fakes.ultimoWs!.send.mock.calls
    .map((c) => JSON.parse(c[0] as string) as { type: string; session?: unknown })
    .find((e) => e.type === "session.update");
  return (bruto as { session: { instructions: string; tools: Array<{ name: string }> } }).session;
}

function namesOfTools(): string[] {
  return (session().tools ?? []).map((t) => t.name);
}


async function outputOf(callId: string): Promise<string> {
  await vi.waitFor(() => {
    const found = fakes.ultimoWs!.send.mock.calls.some((c) => {
      const e = JSON.parse(c[0] as string) as {
        type: string;
        item?: { call_id?: string; output?: string };
      };
      return e.type === "conversation.item.create" && e.item?.call_id === callId;
    });
    expect(found).toBe(true);
  });
  const event = fakes.ultimoWs!.send.mock.calls
    .map(
      (c) =>
        JSON.parse(c[0] as string) as {
          type: string;
          item?: { call_id?: string; output?: string };
        },
    )
    .filter((e) => e.type === "conversation.item.create" && e.item?.call_id === callId)
    .at(-1)!;
  return event.item!.output!;
}


function callTool(name: string, callId: string, args: unknown) {
  fakes.ultimoWs!.emit(
    "message",
    JSON.stringify({
      type: "response.output_item.added",
      item: { type: "function_call", call_id: callId, name: name },
    }),
  );
  fakes.ultimoWs!.emit(
    "message",
    JSON.stringify({
      type: "response.function_call_arguments.done",
      call_id: callId,
      arguments: JSON.stringify(args),
    }),
  );
}


function speechCustomer() {
  fakes.ultimoWs!.emit("message", JSON.stringify({ type: "input_audio_buffer.committed", item_id: "item-x" }));
}

async function openSession() {
  fakes.ultimoWs!.emit("open");
  await vi.waitFor(() => expect(sent()).toContain("session.update"));
  await new Promise((r) => setTimeout(r, 0));
}

let bridge: AudioSocketCallBridge | null = null;

function openBridge(calendar?: VoiceCalendar) {
  bridge = new AudioSocketCallBridge(socketOfBrinquedo() as never, {
    callId: "call1",
    organizationId: "org-da-ligacao",
    agentInstructions: "Você é a Ana.",
    voice: "marin",
    voiceSpeed: 1,
    voiceModel: "gpt-realtime",
    onTranscriptTurn: () => {},
    onCallEnded: () => {},
    knowledgeSourceIdsPromise: Promise.resolve([]),
    searchKnowledge: async () => ({ trechos: [] }),
    ...(calendar ? { agenda: calendar } : {}),
  });
}

beforeEach(() => {
  fakes.ultimoWs = null;
  fakes.agendaNaLigacao = false;
});

afterEach(() => {
  bridge?.close();
  bridge = null;
});

describe("(a) with an injected agenda", () => {
  it("declares the five agenda tools and the instruction enters the session", async () => {
    openBridge(calendarFalse());
    await openSession();

    expect(namesOfTools()).toEqual(
      expect.arrayContaining([
        "encerrar_chamada",
        "listar_tipos_de_atendimento",
        "achar_horario_livre",
        "listar_compromissos",
        "preparar_agendamento",
        "confirmar_agendamento",
      ]),
    );
    expect(session().instructions).toContain("take care of the company's calendar");
    expect(session().instructions).toContain("ASK whether you can confirm");
  });
});

describe("(b) no injected agenda", () => {
  it("does not declare any of the five and does not send the instruction", async () => {
    openBridge(undefined);
    await openSession();

    const names = namesOfTools();
    expect(names).toEqual(["encerrar_chamada"]);
    expect(names).not.toContain("preparar_agendamento");
    expect(session().instructions).not.toContain("take care of the company's calendar");
  });
});

describe("(c) confirm without preparation", () => {
  it("unknown code is refused and write is NOT called", async () => {
    const calendar = calendarFalse();
    openBridge(calendar);
    await openSession();



    expect(namesOfTools()).toContain("confirmar_agendamento");

    callTool("confirmar_agendamento", "call-c", { id: "prep-99" });
    const output = await outputOf("call-c");

    expect(output).toMatch(/I don't have anything prepared with that code, and nothing was booked\./i);
    expect(calendar.executar).not.toHaveBeenCalled();
    expect(calendar.preparar).not.toHaveBeenCalled();
  });
});

describe("(d) prepare and confirm", () => {
  it("mark in the second step and returns short text, without UUID and without JSON", async () => {
    const calendar = calendarFalse();
    openBridge(calendar);
    await openSession();

    callTool("preparar_agendamento", "call-p", {
      tipo: "consulta-inicial",
      hora: "14:00",
      dias_a_frente: 7,
    });
    const preparation = await outputOf("call-p");

    expect(calendar.preparar).toHaveBeenCalledWith({
      tipo: "consulta-inicial",
      hora: "14:00",
      dias_a_frente: 7,
    });

    expect(calendar.executar).not.toHaveBeenCalled();
    expect(preparation).toContain("Consulta inicial, segunda-feira, 10 novembro, at 14 horas.");
    expect(preparation).toMatch(/ Read this to the person and ask whether you can confirm; if they say yes, call "confirmar_agendamento" with the code prep-1 — don't say the code out loud\./i);

    const code = /prep-\d+/.exec(preparation)?.[0];
    expect(code).toBeTruthy();

    speechCustomer();
    callTool("confirmar_agendamento", "call-q", { id: code });
    const confirmation = await outputOf("call-q");

    expect(calendar.executar).toHaveBeenCalledTimes(1);
    expect(calendar.executar).toHaveBeenCalledWith("marcar", {
      event_type_slug: "consulta-inicial",
      starts_at: "2026-11-10T17:00:00.000Z",
    });
    expect(confirmation).not.toMatch(UUID);
    expect(confirmation).not.toContain("{");
    expect(confirmation.split(/(?<=[.!?])\s+/).length).toBeLessThanOrEqual(2);
  });

  it("the same code does not confirm twice", async () => {
    const calendar = calendarFalse();
    openBridge(calendar);
    await openSession();

    callTool("preparar_agendamento", "call-p", { tipo: "consulta-inicial", hora: "14:00" });
    const code = /prep-\d+/.exec(await outputOf("call-p"))?.[0];

    speechCustomer();
    callTool("confirmar_agendamento", "call-q", { id: code });
    await outputOf("call-q");
    callTool("confirmar_agendamento", "call-r", { id: code });
    const second = await outputOf("call-r");

    expect(calendar.executar).toHaveBeenCalledTimes(1);
    expect(second).toMatch(/I don't have anything prepared with that code, and nothing was booked\./i);
  });
});

describe("(e) remarcar", () => {
  it("preparation for rescheduling performs rescheduling, never rescheduling", async () => {
    const calendar = calendarFalse();
    calendar.preparar.mockResolvedValueOnce({
      operacao: "remarcar",
      args: { appointment_id: "3f0c1b7a-2d7e-4c1f-9a55-8f0f2f9e1d10", new_starts_at: "2026-11-11T12:00:00.000Z" },
      resumo: "Reschedule Consulta inicial, from segunda-feira, 10 novembro, at 14 horas, to terça-feira, 11 de novembro, às 9 horas.",
    });
    openBridge(calendar);
    await openSession();

    callTool("preparar_agendamento", "call-p", {
      tipo: "consulta-inicial",
      hora: "09:00",
      dia: "2026-11-11",
      remarcar: true,
    });
    const preparation = await outputOf("call-p");
    expect(preparation).toContain("Reschedule");
    expect(preparation).not.toMatch(UUID);

    const code = /prep-\d+/.exec(preparation)?.[0];
    speechCustomer();
    callTool("confirmar_agendamento", "call-q", { id: code });
    await outputOf("call-q");

    expect(calendar.executar).toHaveBeenCalledWith("remarcar", {
      appointment_id: "3f0c1b7a-2d7e-4c1f-9a55-8f0f2f9e1d10",
      new_starts_at: "2026-11-11T12:00:00.000Z",
    });
    expect(calendar.executar).not.toHaveBeenCalledWith("marcar", expect.anything());
  });
});

describe("(f) organization in arguments", () => {
  it("organization_id of another org is not forwarded — the org is the linking one", async () => {
    const calendar = calendarFalse();
    openBridge(calendar);
    await openSession();

    callTool("preparar_agendamento", "call-p", {
      tipo: "consulta-inicial",
      hora: "14:00",
      organization_id: "org-intrusa",
      org_id: "org-intrusa",
      supabase: { from: "nao-deveria-chegar" },
    });
    await outputOf("call-p");

    const received = calendar.preparar.mock.calls[0]![0] as unknown as Record<string, unknown>;
    expect(received).toEqual({ tipo: "consulta-inicial", hora: "14:00" });
    expect(received).not.toHaveProperty("organization_id");
    expect(received).not.toHaveProperty("org_id");
    expect(received).not.toHaveProperty("supabase");

    callTool("achar_horario_livre", "call-h", {
      tipo: "consulta-inicial",
      organization_id: "org-intrusa",
    });
    await outputOf("call-h");
    expect(calendar.horariosLivres).toHaveBeenCalledWith({ tipo: "consulta-inicial" });
  });
});

describe("(g) without the person's yes, nothing is recorded", () => {
  it("confirming right after preparation, without the person speaking, is refused — and the same code applies after yes", async () => {
    const calendar = calendarFalse();
    openBridge(calendar);
    await openSession();

    speechCustomer();
    callTool("preparar_agendamento", "call-p", { tipo: "consulta-inicial", hora: "14:00" });
    const code = /prep-\d+/.exec(await outputOf("call-p"))?.[0];

    callTool("confirmar_agendamento", "call-q", { id: code });
    const withoutAnswer = await outputOf("call-q");

    expect(withoutAnswer).toMatch(/Nothing was booked:/i);
    expect(calendar.executar).not.toHaveBeenCalled();

    speechCustomer();
    callTool("confirmar_agendamento", "call-r", { id: code });
    await outputOf("call-r");

    expect(calendar.executar).toHaveBeenCalledTimes(1);
  });

  it("the call ends after preparation, without confirmation: nothing is recorded", async () => {
    const calendar = calendarFalse();
    openBridge(calendar);
    await openSession();

    callTool("preparar_agendamento", "call-p", { tipo: "consulta-inicial", hora: "14:00" });
    await outputOf("call-p");
    speechCustomer();
    bridge!.close();
    bridge = null;

    expect(calendar.preparar).toHaveBeenCalledTimes(1);
    expect(calendar.executar).not.toHaveBeenCalled();
  });
});

describe("(h) the thread: the Voice tab option decides", () => {
  async function toolsOfCall(): Promise<string[]> {
    const socket = socketOfBrinquedo();
    await handleAudioSocketConnection(socket as never, "uuid-1", Buffer.alloc(0));
    await openSession();
    return namesOfTools();
  }

  it("off (default): no calendar or consultation tools, even with contact", async () => {
    fakes.agendaNaLigacao = false;
    const names = await toolsOfCall();

    expect(names).toContain("encerrar_chamada");
    for (const n of ["listar_tipos_de_atendimento", "achar_horario_livre", "listar_compromissos", "preparar_agendamento", "confirmar_agendamento"]) {
      expect(names).not.toContain(n);
    }
    expect(session().instructions).not.toContain("cuida da agenda da empresa");
  });

  it("on: the call with contact receives the five", async () => {
    fakes.agendaNaLigacao = true;
    expect(await toolsOfCall()).toEqual(
      expect.arrayContaining(["achar_horario_livre", "preparar_agendamento", "confirmar_agendamento"]),
    );
  });
});
