import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { lerFiltroDePalavraChave } from "@/lib/agent-engine/agent/palavra-chave-do-gatilho";

const mocks = vi.hoisted(() => ({
  passagem: vi.fn(),
  emHandoff: vi.fn(),
  aviso: vi.fn(),
  cancel: vi.fn(),
}));

vi.mock("@/lib/agent-engine/agent/human-handoff", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isLeadInHandoff: mocks.emHandoff,
  performHumanHandoff: mocks.passagem,
}));
vi.mock("@/lib/agent-engine/agent/aviso-de-escalacao", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  avisarLeadDaEscalacao: mocks.aviso,
}));
vi.mock("@/lib/agent-engine/cron/scheduler", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  cancelPendingCronsForLead: mocks.cancel,
}));

import { runAgentTurn } from "@/lib/agent-engine/agent/inbound-turn";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const CHANNEL = "44444444-4444-4444-8444-444444444444";
const JOB = "55555555-5555-4555-8555-555555555555";
const MESSAGE = "66666666-6666-4666-8666-666666666666";


const FILTER = lerFiltroDePalavraChave({
  events: ["message"],
  filters: { ignore_groups: true, ignore_self: true, keyword_regex: "orçamento|pedido" },
})!;

interface Row {
  direction: "inbound" | "outbound";
  type: string;
  body: string | null;
  media_url: string | null;
  media_storage_path: string | null;
  media_mime: string | null;
  media_derived_text: string | null;
  sent_at: Date;
  sent_via?: string | null;
  ai_actor_id?: string | null;
  status?: string;
}

function text(
  direction: Row["direction"],
  body: string,
  minutes: number,
  author?: { sent_via: string; ai_actor_id?: string | null; status?: string },
): Row {
  return {
    direction,
    type: "text",
    body,
    media_url: null,
    media_storage_path: null,
    media_mime: null,
    media_derived_text: null,
    sent_at: new Date(Date.UTC(2026, 9, 6, 15, minutes)),
    ...(author === undefined
      ? {}
      : {
          sent_via: author.sent_via,
          ai_actor_id: author.ai_actor_id ?? null,
          status: author.status ?? "delivered",
        }),
  };
}


function audioWithoutTranscription(minutes: number): Row {
  return {
    direction: "inbound",
    type: "audio",
    body: null,
    media_url: "https://cdn.example/audio.ogg",
    media_storage_path: null,
    media_mime: "audio/ogg",
    media_derived_text: null,
    sent_at: new Date(Date.UTC(2026, 9, 6, 15, minutes)),
  };
}

const ROW_CONTACT = {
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

function poolWith(
  history: Row[],
  fixada: Row | null,
  opts: {

    atendimentoDesde?: Date | null;
  } = {},
) {
  const since = opts.atendimentoDesde ?? null;
  return {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes("m.metadata->>'ai_actor_id'")) {
        const agent = String(params?.[2] ?? "");
        const answered = history.some(
          (l) =>
            l.direction === "outbound" &&
            l.sent_via === "ai" &&
            (l.ai_actor_id ?? null) === agent &&
            l.status !== "failed" &&
            (since === null || l.sent_at >= since),
        );
        return { rows: [{ respondeu: answered }] };
      }
      if (/from contacts where organization_id = \$1 and id = \$2/.test(sql)) {
        return { rows: [ROW_CONTACT] };
      }
      if (sql.includes("from messages") && /and id = \$3/.test(sql)) {
        return { rows: fixada === null ? [] : [fixada] };
      }
      if (sql.includes("from messages") && sql.includes("media_mime")) {

        return { rows: [...history].reverse() };
      }
      if (sql.includes("playbook_pointers")) {
        return { rows: [{ layer: "platform", version_id: "v1", content: "plataforma" }] };
      }
      return { rows: [] };
    }),
  } as never;
}

function logFalse() {
  const info = vi.fn();
  return { info, warn: vi.fn(), error: vi.fn(), debug: vi.fn(), infoChamado: info };
}

async function shift(
  pool: never,
  filter: RegExp | null,
  log: ReturnType<typeof logFalse>,
  modo: "sem-roteador" | "com-roteador" = "sem-roteador",
  agent = "agente-1",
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
    clock: () => new Date("2026-10-06T15:00:00Z"),

    channel: () => ({ send: vi.fn(async () => ({ kind: "sent" })) }),
  };
  await runAgentTurn(deps as never, job as never, pool, { workerId: "w" }, {
    resolvedAgent: {
      config: {
        agentId: agent,
        versionId: "v1",
        operationMode: "automatic",
        pausedAt: null,
        systemPrompt: "persona",
        toolIds: [],
        casesEnabled: false,
        historyMessageWindow: 20,
        historyTokenWindow: 1000,
        handoffKeywords: [],
        filtroDePalavraChave: filter,
      },


      routerId: modo === "com-roteador" ? "router-1" : null,
      intentName: modo === "com-roteador" ? "vendas" : null,
      confidence: modo === "com-roteador" ? 0.9 : null,
      outcome: modo === "com-roteador" ? "reclassified" : "fallback",
    },
    channelSessionId: CHANNEL,
    conversationId: CONVERSATION,
    inboundMessageId: MESSAGE,
    buildOpening: () => "",
  } as never);
}


const messagesOfLog = (log: ReturnType<typeof logFalse>): string[] =>
  log.infoChamado.mock.calls.map((c) => String(c[0]));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.emHandoff.mockResolvedValue(false);
  mocks.aviso.mockResolvedValue({ avisado: true });
  mocks.passagem.mockResolvedValue(undefined);
  mocks.cancel.mockResolvedValue(0);
});

describe("REAL shift — the filter that STOPS and what FOLLOWS", () => {
  it("message outside the filter: the shift ends, without reaching the model", async () => {
    const log = logFalse();
    const pool = poolWith(
      [text("outbound", "Oi! Como posso ajudar?", 0), text("inbound", "camiseta azul, tamanho M", 3)],
      text("inbound", "camiseta azul, tamanho M", 3),
    );


    await expect(shift(pool, FILTER, log)).resolves.toBeUndefined();
    expect(messagesOfLog(log).some((m) => m.includes("turno pulado"))).toBe(true);
    expect(mocks.passagem, "nada aqui pede humano").not.toHaveBeenCalled();
  });

  it("message WITH the word: the shift continues to the model (the gate does not shut down)", async () => {
    const pool = poolWith(
      [text("outbound", "Oi! Como posso ajudar?", 0), text("inbound", "quero um orçamento de camiseta", 3)],
      text("inbound", "quero um orçamento de camiseta", 3),
    );



    await expect(shift(pool, FILTER, logFalse())).rejects.toThrow(/LLM config/);
  });

  it("CONTROL — without any filter the same message continues (the gate is not the shift)", async () => {
    const pool = poolWith(
      [text("outbound", "Hi!", 0), text("inbound", "camiseta azul, tamanho M", 3)],
      text("inbound", "camiseta azul, tamanho M", 3),
    );
    await expect(shift(pool, null, logFalse())).rejects.toThrow(/LLM config/);
  });
});

describe("point 3 of the CR — the RAJADA is judged by the total", () => {
  it("'hi' (the job message) + 'I want a quote' (coalesced) ENTER", async () => {

    const pool = poolWith(
      [
        text("outbound", "Oi! Como posso ajudar?", 0),
        text("inbound", "oi", 3),
        text("inbound", "quero um orçamento", 4),
      ],
      text("inbound", "oi", 3),
    );


    await expect(shift(pool, FILTER, logFalse())).rejects.toThrow(/LLM config/);
  });

  it("burst in which no message home keeps stopping", async () => {
    const log = logFalse();
    const pool = poolWith(
      [
        text("outbound", "Hi!", 0),
        text("inbound", "oi", 3),
        text("inbound", "camiseta azul, tamanho M", 4),
      ],
      text("inbound", "oi", 3),
    );
    await expect(shift(pool, FILTER, log)).resolves.toBeUndefined();
    expect(messagesOfLog(log).some((m) => m.includes("turno pulado"))).toBe(true);
  });
});

describe("point 2 of the CR — media arrives as [audio], not as null", () => {
  it("audio without transcription goes through the filter (OPEN failure of media runs)", async () => {
    const fixada = audioWithoutTranscription(3);
    const pool = poolWith([text("outbound", "Hi!", 0), fixada], fixada);



    await expect(shift(pool, FILTER, logFalse())).rejects.toThrow(/LLM config/);
  });
});

describe("CR point 1 — detections run BEFORE the gate", () => {
  it("attendant request without filter word: handoff happens", async () => {
    const log = logFalse();
    const pool = poolWith(
      [text("outbound", "Hi!", 0), text("inbound", "quero falar com um atendente", 3)],
      text("inbound", "quero falar com um atendente", 3),
    );



    await expect(shift(pool, FILTER, log)).resolves.toBeUndefined();
    expect(mocks.passagem).toHaveBeenCalledTimes(1);
    expect(mocks.passagem.mock.calls[0]?.[2]).toEqual(
      expect.objectContaining({ reason: "requested_human" }),
    );
    expect(mocks.aviso, "o lead tem de ser avisado da passagem").toHaveBeenCalledTimes(1);
    expect(messagesOfLog(log).some((m) => m.includes("handoff humano acionado"))).toBe(true);
  });

  it("Ambiguous opt-out without filter word: mute and escalate in Central", async () => {
    const pool = poolWith(
      [text("outbound", "Hi!", 0), text("inbound", "me deixa em paz", 3)],
      text("inbound", "me deixa em paz", 3),
    );

    await expect(shift(pool, FILTER, logFalse())).resolves.toBeUndefined();
    expect(mocks.passagem).toHaveBeenCalledTimes(1);
    expect(mocks.passagem.mock.calls[0]?.[2]).toEqual(
      expect.objectContaining({ reason: "suspected_optout" }),
    );
    expect(mocks.aviso).toHaveBeenCalledTimes(1);
  });

  it("human request in RAJADA (2nd message) also passes through the gate", async () => {


    const pool = poolWith(
      [
        text("outbound", "Hi!", 0),
        text("inbound", "oi", 3),
        text("inbound", "quero falar com uma pessoa", 4),
      ],
      text("inbound", "oi", 3),
    );

    await expect(shift(pool, FILTER, logFalse())).resolves.toBeUndefined();
    expect(mocks.passagem.mock.calls[0]?.[2]).toEqual(
      expect.objectContaining({ reason: "requested_human" }),
    );
  });
});

describe("#3142 — filter decides INPUT, not each message", () => {

  const doAgent = { sent_via: "ai", ai_actor_id: "agente-1" };

  const PURCHASE_BLUE = text("inbound", "camiseta azul, tamanho M", 3);

  it("NO router — the SAME agent already responded to this service: the filter won't shut down", async () => {
    const log = logFalse();
    const pool = poolWith(
      [
        text("inbound", "quero um orçamento", 1),
        text("outbound", "Qual o produto?", 2, doAgent),
        PURCHASE_BLUE,
      ],
      PURCHASE_BLUE,
    );



    await expect(shift(pool, FILTER, log, "sem-roteador")).rejects.toThrow(/LLM config/);
    expect(
      messagesOfLog(log).some((m) => m.includes("turno pulado")),
      "o turno de quem já respondeu não pode ser calado pelo filtro",
    ).toBe(false);
  });

  it("WITH router (reclassified) — the SAME anchor applies: it doesn’t shut up", async () => {
    const log = logFalse();
    const pool = poolWith(
      [
        text("inbound", "quero um orçamento", 1),
        text("outbound", "Qual o produto?", 2, doAgent),
        PURCHASE_BLUE,
      ],
      PURCHASE_BLUE,
    );

    await expect(shift(pool, FILTER, log, "com-roteador")).rejects.toThrow(/LLM config/);
    expect(messagesOfLog(log).some((m) => m.includes("turno pulado"))).toBe(false);
  });

  it("INPUT CONTROL, NO router — no response from this agent: continues to remain silent", async () => {
    const log = logFalse();
    const pool = poolWith(
      [text("outbound", "Oi! Como posso ajudar?", 0), PURCHASE_BLUE],
      PURCHASE_BLUE,
    );
    await expect(shift(pool, FILTER, log, "sem-roteador")).resolves.toBeUndefined();
    expect(messagesOfLog(log).some((m) => m.includes("turno pulado"))).toBe(true);
  });

  it("INPUT CONTROL, WITH router — a silent message does not engage on its own", async () => {
    const log = logFalse();
    const pool = poolWith(
      [text("inbound", "oi", 1), PURCHASE_BLUE],
      PURCHASE_BLUE,
    );
    await expect(shift(pool, FILTER, log, "com-roteador")).resolves.toBeUndefined();
    expect(messagesOfLog(log).some((m) => m.includes("turno pulado"))).toBe(true);
  });

  it("POINT 2 — talking about ANOTHER agent does not engage the agent who will respond", async () => {
    const log = logFalse();
    const pool = poolWith(
      [
        text("outbound", "Sou do suporte, em que posso ajudar?", 1, {
          sent_via: "ai",
          ai_actor_id: "agente-suporte",
        }),
        PURCHASE_BLUE,
      ],
      PURCHASE_BLUE,
    );
    await expect(shift(pool, FILTER, log, "com-roteador")).resolves.toBeUndefined();
    expect(messagesOfLog(log).some((m) => m.includes("turno pulado"))).toBe(true);
  });

  it("POINT 2, the other side — the agent's OWN response engages, with router", async () => {
    const pool = poolWith(
      [
        text("outbound", "Sou de vendas, qual o produto?", 1, {
          sent_via: "ai",
          ai_actor_id: "agente-vendas",
        }),
        PURCHASE_BLUE,
      ],
      PURCHASE_BLUE,
    );
    await expect(shift(pool, FILTER, logFalse(), "com-roteador", "agente-vendas")).rejects.toThrow(
      /LLM config/,
    );
  });

  it("CONTROL — FAILED sending is not a response: the filter is still valid", async () => {
    const log = logFalse();
    const pool = poolWith(
      [
        text("outbound", "Qual o produto?", 1, { ...doAgent, status: "failed" }),
        PURCHASE_BLUE,
      ],
      PURCHASE_BLUE,
    );
    await expect(shift(pool, FILTER, log)).resolves.toBeUndefined();
    expect(messagesOfLog(log).some((m) => m.includes("turno pulado"))).toBe(true);
  });

  it("CONTROL — agent response in the PREVIOUS service does not engage this", async () => {
    const log = logFalse();
    const pool = poolWith(
      [
        text("outbound", "Qual o produto?", 1, doAgent),
        text("inbound", "camiseta azul, tamanho M", 9),
      ],
      text("inbound", "camiseta azul, tamanho M", 9),
      { atendimentoDesde: new Date(Date.UTC(2026, 9, 6, 15, 5)) },
    );
    await expect(shift(pool, FILTER, log)).resolves.toBeUndefined();
    expect(messagesOfLog(log).some((m) => m.includes("turno pulado"))).toBe(true);
  });

  it("CONTROL — OPERATOR speech does not engage the agent (sent_via='user')", async () => {
    const log = logFalse();
    const pool = poolWith(
      [text("outbound", "Já te respondo!", 1, { sent_via: "user" }), PURCHASE_BLUE],
      PURCHASE_BLUE,
    );
    await expect(shift(pool, FILTER, log)).resolves.toBeUndefined();
    expect(messagesOfLog(log).some((m) => m.includes("turno pulado"))).toBe(true);
  });

  it("CONTROL — without a filter configured, the shift remains identical (with or without an anchor)", async () => {
    const pool = poolWith([text("outbound", "Hi!", 0), PURCHASE_BLUE], PURCHASE_BLUE);
    await expect(shift(pool, null, logFalse(), "com-roteador")).rejects.toThrow(/LLM config/);
  });

  it("CONTROL — engagement does NOT beat human request (turn start order remains)", async () => {
    const log = logFalse();
    const order = text("inbound", "quero falar com um atendente", 3);
    const pool = poolWith([text("outbound", "Qual o produto?", 1, doAgent), order], order);
    await expect(shift(pool, FILTER, log, "com-roteador")).resolves.toBeUndefined();
    expect(mocks.passagem).toHaveBeenCalledTimes(1);
    expect(mocks.passagem.mock.calls[0]?.[2]).toEqual(
      expect.objectContaining({ reason: "requested_human" }),
    );
  });

  it("CONTROL — engagement does NOT beat ambiguous opt-out", async () => {
    const optOut = text("inbound", "me deixa em paz", 3);
    const pool = poolWith([text("outbound", "Qual o produto?", 1, doAgent), optOut], optOut);
    await expect(shift(pool, FILTER, logFalse(), "com-roteador")).resolves.toBeUndefined();
    expect(mocks.passagem.mock.calls[0]?.[2]).toEqual(
      expect.objectContaining({ reason: "suspected_optout" }),
    );
  });

  it("CONTROL — open failure remains open: broken regex does not become a gag", async () => {


    const broken = lerFiltroDePalavraChave({ filters: { keyword_regex: "(orçamento" } });
    expect(broken).toBeNull();
    const pool = poolWith([text("outbound", "Hi!", 0), PURCHASE_BLUE], PURCHASE_BLUE);
    await expect(shift(pool, broken, logFalse())).rejects.toThrow(/LLM config/);
  });
});

describe("wiring — the gate comes AFTER the two detections", () => {
  const SOURCE = readFileSync(
    join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
    "utf8",
  );

  it("runTurnoDoAgente: detections, then the filter, then the window", () => {
    const i = SOURCE.indexOf("async function executarTurnoDoAgente(");
    expect(i, "executarTurnoDoAgente sumiu do fonte").toBeGreaterThan(-1);
    const t = SOURCE.slice(i);
    const handoff = t.indexOf("detectHumanHandoffRequest(texto)");
    const optOut = t.indexOf("detectAmbiguousOptOut(texto)");
    const filter = t.indexOf("turnoDisparaNasMensagens(");
    const window = t.indexOf("msAteAJanelaAbrir(agentConfig.janelaDeAtendimento");
    expect(handoff, "a detecção de pedido de humano não está no turno").toBeGreaterThan(-1);
    expect(optOut, "a detecção de opt-out não está no turno").toBeGreaterThan(-1);
    expect(filter, "o portão do filtro sumiu do turno").toBeGreaterThan(-1);
    expect(filter, "o portão voltou para cima do handoff").toBeGreaterThan(handoff);
    expect(filter, "o portão voltou para cima do opt-out").toBeGreaterThan(optOut);

    expect(window).toBeGreaterThan(filter);
  });

  it("the gate judges `inboundsPendentes` (the burst), not just the message set", () => {
    const i = SOURCE.indexOf("async function executarTurnoDoAgente(");
    const t = SOURCE.slice(i);
    expect(t).toMatch(
      /inboundsPendentes\.length > 0\s*\?\s*inboundsPendentes\s*:\s*mensagemDoJob/,
    );
  });

  it("the gate reads the anchor of the agent that will respond, BEFORE judging the message", () => {
    const i = SOURCE.indexOf("async function executarTurnoDoAgente(");
    const t = SOURCE.slice(i);
    const reading = t.indexOf("agenteJaRespondeuNoAtendimento(pool");
    expect(reading, "a leitura da âncora sumiu do turno").toBeGreaterThan(-1);
    expect(t, "a âncora precisa ser do agente que vai responder").toMatch(
      /agentId: agentConfig\.agentId/,
    );
    expect(t, "o portão parou de consultar a âncora").toMatch(/!agenteJaEngajado/);


    expect(reading).toBeLessThan(t.indexOf("turnoDisparaNasMensagens("));
  });

  it("the router sticky is NOT the anchor anymore", () => {
    const i = SOURCE.indexOf("async function executarTurnoDoAgente(");
    const t = SOURCE.slice(i);
    expect(t, "o turno voltou a ler o engajamento da resolução").not.toMatch(
      /'agenteJaEngajado' in routed/,
    );
    const RESOLUTION = readFileSync(
      join(process.cwd(), "lib/agent-engine/agent/resolve-turn-agent.ts"),
      "utf8",
    );
    expect(RESOLUTION, "a resolução voltou a carregar sinal de engajamento").not.toMatch(
      /agenteJaEngajado/,
    );
  });

  it("the anchor is the agent's outbound anchor (sent_via='ai' + metadata.ai_actor_id), not the sticky", () => {
    const ANCORA = readFileSync(
      join(process.cwd(), "lib/agent-engine/agent/agente-ja-respondeu.ts"),
      "utf8",
    );
    expect(ANCORA).toMatch(/m\.sent_via = 'ai'/);
    expect(ANCORA).toMatch(/m\.metadata->>'ai_actor_id' = \$3/);
    expect(ANCORA).toMatch(/m\.status <> 'failed'/);

    expect(ANCORA).toMatch(/m\.sent_at >= c\.service_started_at/);

    expect(ANCORA.slice(ANCORA.indexOf("select exists"))).not.toMatch(/active_ai_agent_id/);
  });
});
