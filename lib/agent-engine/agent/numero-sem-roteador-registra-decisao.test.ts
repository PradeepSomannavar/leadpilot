import { beforeEach, describe, expect, it, vi } from "vitest";

const spies = vi.hoisted(() => ({
  destino: vi.fn(),
  funis: vi.fn(),
}));

vi.mock("@/lib/agent-engine/agent/destino-da-intencao", () => ({
  aplicaDestinoDaIntencao: spies.destino,
  funisDeProdutoDoRoteador: spies.funis,
}));

import { runAgentTurn } from "@/lib/agent-engine/agent/inbound-turn";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const CHANNEL = "44444444-4444-4444-8444-444444444444";
const JOB = "55555555-5555-4555-8555-555555555555";
const JOB_2 = "55555555-5555-4555-8555-555555555556";
const MESSAGE = "66666666-6666-4666-8666-666666666666";

/** Terça 15h BRT — dentro das duas janelas (anti-ban e agente). */
const TUESDAY_15_H = new Date("2026-10-06T18:00:00Z");

const AGENT = {
  agentId: "agente-principal",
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
};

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

function text(direction: Linha["direction"], body: string, minutes: number): Linha {
  return {
    direction,
    type: "text",
    body,
    media_url: null,
    media_storage_path: null,
    media_mime: null,
    media_derived_text: null,
    sent_at: new Date(Date.UTC(2026, 9, 6, 15, minutes)),
  };
}

const OF_CUSTOMER = text("inbound", "quero agendar uma visita", 3);
const HISTORY = [text("outbound", "Oi! Como posso ajudar?", 0), OF_CUSTOMER];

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

function jobOfTurn(id: string = JOB) {
  return {
    id,
    organization_id: ORG,
    contact_id: CONTACT,
    kind: "inbound_turn",
    payload: {},
    attempts: 1,
    claimed_by: "w",
    claimed_at: TUESDAY_15_H,
    created_at: TUESDAY_15_H,
  };
}

interface Consulta {
  sql: string;
  params: unknown[];
}

function databaseFake() {
  const decisions: unknown[][] = [];
  const queries: Consulta[] = [];
  const pool = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params: params ?? [] });
      if (sql.includes("insert into ai_router_decisions")) {
        decisions.push(params ?? []);
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("from ai_router_decisions")) {
        const jobId = params?.[1];
        return { rows: decisions.some((d) => d[7] === jobId) ? [{ existe: 1 }] : [] };
      }
      if (/from contacts where organization_id = \$1 and id = \$2/.test(sql)) {
        return { rows: [ROW_OF_CONTACT] };
      }
      if (sql.includes("from messages") && /and id = \$3/.test(sql)) {
        return { rows: [OF_CUSTOMER] };
      }
      if (sql.includes("from messages") && sql.includes("media_mime")) {
        return { rows: [...HISTORY].reverse() };
      }
      if (sql.includes("playbook_pointers")) {
        return { rows: [{ layer: "platform", version_id: "v1", content: "plataforma" }] };
      }
      return { rows: [], rowCount: 0 };
    }),
  };
  return { pool, decisoes: decisions, consultas: queries };
}

function logFake() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}


const WITHOUT_ROUTER = {
  config: AGENT,
  routerId: null,
  intentName: null,
  confidence: null,
  outcome: "no_router",
} as const;

async function handoff(
  database: ReturnType<typeof databaseFake>,
  options: { jobId?: string; channelSessionId?: string; log?: ReturnType<typeof logFake> } = {},
): Promise<{ erro: Error | null; log: ReturnType<typeof logFake> }> {
  const log = options.log ?? logFake();
  try {
    await runAgentTurn(
      {
        log,
        llmCfg: {},
        crmCfg: {},
        knobs: { maxSteps: 1 },
        clock: () => TUESDAY_15_H,
      } as never,
      jobOfTurn(options.jobId ?? JOB) as never,
      database.pool as never,
      { workerId: "w" },
      {
        resolvedAgent: WITHOUT_ROUTER,
        channelSessionId: options.channelSessionId ?? CHANNEL,
        conversationId: CONVERSATION,
        inboundMessageId: MESSAGE,
        buildOpening: () => "",
      } as never,
    );
    return { erro: null, log };
  } catch (err) {
    return { erro: err as Error, log };
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  spies.funis.mockResolvedValue([]);
  spies.destino.mockResolvedValue({ status: "movido" });
});

describe("#4340 (a) number without a router records ONE no_match decision and keeps the main agent", () => {
  it("records a row with no_match outcome, null router_id and the serving agent", async () => {
    const databaseLocal = databaseFake();

    const { erro: errorLocal } = await handoff(databaseLocal);



    expect(String(errorLocal?.message)).toMatch(/nonexistent organization while resolving the LLM config/);
    expect(databaseLocal.decisoes, "número sem roteador não gravou decisão nenhuma").toHaveLength(1);

    const [org, routerId, conversation, intent, confidenceLocal, agent, outcome, jobId] = databaseLocal.decisoes[0]!;
    expect(org).toBe(ORG);
    expect(routerId, "a linha do número sem roteador não pode inventar router_id").toBeNull();
    expect(conversation).toBe(CONVERSATION);
    expect(intent).toBeNull();
    expect(confidenceLocal).toBeNull();
    expect(agent, "o agente que de fato atendeu o turno tem de estar na linha").toBe("agente-principal");
    expect(outcome).toBe("no_match");
    expect(jobId).toBe(JOB);
  });

  it("routerless-number record appears ONCE per turn as info, not a warning", async () => {
    const databaseLocal2 = databaseFake();
    const log = logFake();

    await handoff(databaseLocal2, { log });

    const withoutRouter = ([messageLocal]: unknown[]) =>
      String(messageLocal).toLowerCase().includes("sem roteador");
    const notices = log.info.mock.calls.filter(withoutRouter);
    expect(notices, "o registro de número sem roteador tem de sair exatamente uma vez").toHaveLength(1);

    expect(log.warn.mock.calls.filter(withoutRouter)).toHaveLength(0);
    expect(notices[0]?.[1]).toMatchObject({ conversation_id: CONVERSATION, agent_id: "agente-principal" });
  });
});

describe("#4340 (b) one row PER TURN: neither two in one turn nor one for two turns", () => {
  it("two turns in the same conversation produce two rows, one per job", async () => {
    const databaseLocal3 = databaseFake();

    await handoff(databaseLocal3, { jobId: JOB });
    await handoff(databaseLocal3, { jobId: JOB_2 });

    expect(databaseLocal3.decisoes, "um dos dois turnos ficou invisível").toHaveLength(2);
    expect(databaseLocal3.decisoes.map((d) => d[7])).toEqual([JOB, JOB_2]);
  });

  it("replaying the SAME rescheduled job does not duplicate the row", async () => {
    const databaseLocal4 = databaseFake();

    await handoff(databaseLocal4);
    expect(databaseLocal4.decisoes).toHaveLength(1);


    await handoff(databaseLocal4);

    expect(databaseLocal4.decisoes, "a reexecução do mesmo job gravou a decisão duas vezes").toHaveLength(1);
    expect(databaseLocal4.consultas.filter((c) => c.sql.includes("select 1 from ai_router_decisions"))).toHaveLength(2);
  });
});

describe("#4340 (c) conversations without channel_session_id invent no decision", () => {
  it("no number means no 'number without router' to identify: records nothing", async () => {
    const databaseLocal5 = databaseFake();

    await handoff(databaseLocal5, { channelSessionId: "" });

    expect(databaseLocal5.decisoes, "gravou decisão de roteamento para uma conversa sem número").toHaveLength(0);
  });
});

describe("#4340 CONTROLS — existing records remain unchanged", () => {
  it("a turn with a real router still records its decision, not no_match", async () => {
    const databaseLocal6 = databaseFake();
    const log = logFake();



    await runAgentTurn(
      { log, llmCfg: {}, crmCfg: {}, knobs: { maxSteps: 1 }, clock: () => TUESDAY_15_H } as never,
      jobOfTurn() as never,
      databaseLocal6.pool as never,
      { workerId: "w" },
      {
        resolvedAgent: {
          config: AGENT,
          routerId: "router-1",
          intentName: "agendamento",
          confidence: 0.9,
          outcome: "classified",
        },
        channelSessionId: CHANNEL,
        conversationId: CONVERSATION,
        inboundMessageId: MESSAGE,
        buildOpening: () => "",
      } as never,
    ).catch(() => undefined);

    expect(databaseLocal6.decisoes).toHaveLength(1);
    expect(databaseLocal6.decisoes[0]?.[1]).toBe("router-1");
    expect(databaseLocal6.decisoes[0]?.[6]).toBe("classified");
    expect(
      [...log.info.mock.calls, ...log.warn.mock.calls].filter(([m]) =>
        String(m).toLowerCase().includes("sem roteador"),
      ),
      "registro de número sem roteador num turno que TEM roteador",
    ).toHaveLength(0);
  });
});
