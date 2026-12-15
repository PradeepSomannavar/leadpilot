import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({

  contextos: [] as unknown[],
}));

vi.mock("@/lib/agent-engine/edge/crm/get-lead-context", async (importOriginal) => {
  const real = (await importOriginal()) as unknown as {
    getLeadContext: (...args: never[]) => Promise<unknown>;
  } & Record<string, unknown>;
  return {
    ...real,
    getLeadContext: async (...args: never[]) => {
      const result = await real.getLeadContext(...args);
      mocks.contextos.push(result);
      return result;
    },
  };
});

import { messageBody } from "@/lib/agent-engine/edge/crm/get-lead-context";
import { runAgentTurn } from "@/lib/agent-engine/agent/inbound-turn";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const CHANNEL = "44444444-4444-4444-8444-444444444444";
const JOB = "55555555-5555-4555-8555-555555555555";
const MESSAGE = "66666666-6666-4666-8666-666666666666";
// The fake pool has no organization config row; this is the stop after media and context work.
const LLM_CONFIG_STOP = /^nonexistent organization while resolving the LLM config$/;

const START = Date.UTC(2026, 9, 6, 15, 33, 40);

const TRANSCRIPTION_1 = "oi, estou no hotel e o quarto estava sujo, quero reclamar";
const TRANSCRIPTION_2 = "e ninguém apareceu para limpar até agora";

interface Linha {
  direction: "inbound" | "outbound";
  type: string;
  body: string | null;
  media_url: string | null;
  media_storage_path: string | null;
  media_mime: string | null;
  media_derived_text: string | null;
  sent_at: Date;
}

function text(direction: Linha["direction"], body: string, inMs: number): Linha {
  return {
    direction,
    type: "text",
    body,
    media_url: null,
    media_storage_path: null,
    media_mime: null,
    media_derived_text: null,
    sent_at: new Date(START + inMs),
  };
}


function audio(inMsLocal: number, id: string): Linha & { id: string } {
  return {
    id,
    direction: "inbound",
    type: "audio",
    body: null,
    media_url: `https://cdn.example/${id}.ogg`,
    media_storage_path: null,
    media_mime: "audio/ogg",
    media_derived_text: null,
    sent_at: new Date(START + inMsLocal),
  };
}

const ROW_OF_CONTACT = {
  name: "Client",
  display_name: null,
  email: null,
  phone_number: "5511999999999",
  tags: [],
  is_blocked: false,
  is_personal: false,
  source: "whatsapp",
  consent: null,
  is_anonymized: false,
};

interface Estado {

  consultasDeMidia: number;

  prontaNaConsulta: number;

  derivacaoProntaQuandoLeu: boolean | null;
  fixada: Linha & { id: string };
  linhas: () => Linha[];

  idadeDaMidiaMs: number;

  eventos: string[];
}

function poolOfTurn(state: Estado) {
  const query = vi.fn(async (sql: string) => {
    if (/update job_queue/.test(sql) && sql.includes("ultima_inbound_vista_em")) {
      state.eventos.push("anotou");
      return { rows: [] };
    }


    if (sql.includes("media_derived_status")) {
      state.consultasDeMidia += 1;
      if (state.consultasDeMidia >= state.prontaNaConsulta) {
        state.eventos.push("midia-pronta");
        return { rows: [] };
      }
      return {
        rows: [
          {
            type: "audio",
            media_derived_status: "pending",
            quando: new Date(Date.now() - state.idadeDaMidiaMs).toISOString(),
          },
        ],
      };
    }
    if (sql.includes("m.metadata->>'ai_actor_id'")) return { rows: [{ respondeu: false }] };
    if (/from contacts where organization_id = \$1 and id = \$2/.test(sql)) {
      return { rows: [ROW_OF_CONTACT] };
    }
    if (sql.includes("from messages") && /and id = \$3/.test(sql)) {
      return { rows: [state.fixada] };
    }
    if (sql.includes("from messages") && sql.includes("media_mime")) {
      state.derivacaoProntaQuandoLeu = state.consultasDeMidia >= state.prontaNaConsulta;
      state.eventos.push("leu");

      return { rows: [...state.linhas()].reverse() };
    }
    if (sql.includes("playbook_pointers")) {
      return { rows: [{ layer: "platform", version_id: "v1", content: "plataforma" }] };
    }
    return { rows: [] };
  });
  return { query } as never;
}

function logFake() {
  const info = vi.fn();
  const warn = vi.fn();
  return {
    info,
    warn,
    error: vi.fn(),
    frases: () => [...info.mock.calls, ...warn.mock.calls].map((c) => String(c[0])),
  };
}


async function turn(
  stateLocal: Estado,
  log: ReturnType<typeof logFake>,
  sleepLocal: (ms: number) => Promise<void>,
): Promise<void> {
  const job = {
    id: JOB,
    organization_id: ORG,
    contact_id: CONTACT,
    kind: "inbound_turn",
    payload: {},
    attempts: 1,
    claimed_by: "w",
    claimed_at: new Date(),
  };
  const deps = {
    log,
    llmCfg: {},
    crmCfg: {},
    knobs: { maxSteps: 1 },
    clock: () => new Date(Date.now()),
    sleep: sleepLocal,
    channel: () => ({ send: vi.fn(async () => ({ kind: "sent" })) }),
  };
  await runAgentTurn(deps as never, job as never, poolOfTurn(stateLocal), { workerId: "w" }, {
    resolvedAgent: {
      config: {
        agentId: "agente-1",
        versionId: "v1",
        operationMode: "automatic",
        pausedAt: null,
        systemPrompt: "persona",
        toolIds: [],
        casesEnabled: false,
        historyMessageWindow: 20,
        historyTokenWindow: 1000,
        handoffKeywords: [],
        filtroDePalavraChave: null,
      },
      routerId: null,
      intentName: null,
      confidence: null,
      outcome: "fallback",
    },
    channelSessionId: CHANNEL,
    conversationId: CONVERSATION,
    inboundMessageId: MESSAGE,
    buildOpening: () => "",
  } as never);
}


function lastInboundInPrompt(): { body: string; type?: string } {
  const contextLocal = mocks.contextos.at(-1) as
    | { ok: true; context: { messages: { direction: string; body: string; type?: string }[] } }
    | undefined;
  expect(contextLocal?.ok, "o turno não chegou a montar contexto").toBe(true);
  const last = (contextLocal as { context: { messages: { direction: string; body: string }[] } }).context.messages.findLast(
    (m) => m.direction === "inbound",
  );
  expect(last, "o contexto não tem mensagem do cliente").toBeDefined();
  return last as { body: string };
}


function stateOfReport(): Estado {
  const goodDay = text("inbound", "bom dia", 0);
  const audio1 = audio(30_000, "audio-1");
  const audio2 = audio(37_000, "audio-2");
  const stateLocal2: Estado = {
    consultasDeMidia: 0,

    prontaNaConsulta: 3,
    derivacaoProntaQuandoLeu: null,
    fixada: goodDay as Linha & { id: string },
    idadeDaMidiaMs: 30_000,
    eventos: [],
    linhas: () => [
      text("outbound", "Oi! Como posso ajudar?", -20_000),
      goodDay,
      audio1,
      audio2,
    ],
  };
  return stateLocal2;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(START);
});

afterEach(() => {
  mocks.contextos.length = 0;
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("#3836 — audio arriving DURING the turn", () => {
  it("fixture guard: without transcription, prompt would receive [audio]", () => {


    const withoutDerived: Linha = { ...audio(30_000, "audio-1") };
    expect(messageBody(withoutDerived)).toBe("[audio]");
    const withDerived: Linha = { ...withoutDerived, media_derived_text: TRANSCRIPTION_1 };
    expect(messageBody(withDerived)).toContain(TRANSCRIPTION_1);
  });

  it("turn waits for derivation; prompt contains TRANSCRIPTION, never [audio]", async () => {
    const stateLocal3 = stateOfReport();


    stateLocal3.linhas = () => {
      const ready = stateLocal3.consultasDeMidia >= stateLocal3.prontaNaConsulta;
      return [
        text("outbound", "Oi! Como posso ajudar?", -20_000),
        text("inbound", "bom dia", 0),
        { ...audio(30_000, "audio-1"), media_derived_text: ready ? TRANSCRIPTION_1 : null },
        { ...audio(37_000, "audio-2"), media_derived_text: ready ? TRANSCRIPTION_2 : null },
      ];
    };
    const sleepLocal2 = vi.fn(async () => {});

    await expect(turn(stateLocal3, logFake(), sleepLocal2)).rejects.toThrow(LLM_CONFIG_STOP);

    const lastLocal = lastInboundInPrompt();
    expect(lastLocal.body).toContain(TRANSCRIPTION_2);
    expect(lastLocal.body).not.toContain("[audio]");


    expect(stateLocal3.consultasDeMidia).toBeGreaterThanOrEqual(3);
    expect(sleepLocal2).toHaveBeenCalled();
  });

  it("arrivals while waiting are covered by annotation; new message job does not reply again", async () => {
    const stateLocal4 = stateOfReport();
    const sleepLocal3 = vi.fn(async () => {});

    await expect(turn(stateLocal4, logFake(), sleepLocal3)).rejects.toThrow(LLM_CONFIG_STOP);

    const end = stateLocal4.eventos.indexOf("midia-pronta");
    expect(end, "a espera não terminou").toBeGreaterThan(-1);
    const after = stateLocal4.eventos.slice(end);
    expect(after, "não reanotou depois da espera").toContain("anotou");


    expect(after.indexOf("anotou")).toBeLessThan(after.indexOf("leu"));
  });

  it("no pending media means no waiting or reannotation", async () => {
    const stateLocal5 = stateOfReport();
    stateLocal5.prontaNaConsulta = 1;
    await expect(turn(stateLocal5, logFake(), vi.fn(async () => {}))).rejects.toThrow(LLM_CONFIG_STOP);
    expect(stateLocal5.eventos).not.toContain("anotou");
  });

  it("waiting exceeded the cap: no reannotation; audio job still replies for itself", async () => {
    const stateLocal6 = stateOfReport();
    stateLocal6.prontaNaConsulta = Number.POSITIVE_INFINITY;
    const sleepLocal4 = vi.fn(async () => {});
    const log = logFake();

    await expect(turn(stateLocal6, log, sleepLocal4)).rejects.toThrow(LLM_CONFIG_STOP);

    expect(sleepLocal4).toHaveBeenCalled();
    expect(log.frases().some((f) => f.includes("não derivou dentro do teto da espera"))).toBe(true);
    expect(stateLocal6.eventos).not.toContain("anotou");
  });

  it("media stuck beyond cap: turn continues ON TIME with a named outcome", async () => {


    const stateLocal7 = stateOfReport();
    stateLocal7.prontaNaConsulta = Number.POSITIVE_INFINITY;
    stateLocal7.idadeDaMidiaMs = 600_000;
    const sleepLocal5 = vi.fn(async () => {});
    const log = logFake();
    const started = Date.now();

    await expect(turn(stateLocal7, log, sleepLocal5)).rejects.toThrow(LLM_CONFIG_STOP);


    expect(sleepLocal5).not.toHaveBeenCalled();
    expect(Date.now() - started).toBeLessThan(5_000);

    expect(log.frases().some((f) => f.includes("teto da espera"))).toBe(true);


    expect(lastInboundInPrompt().body).toBe("[audio]");
  });
});
