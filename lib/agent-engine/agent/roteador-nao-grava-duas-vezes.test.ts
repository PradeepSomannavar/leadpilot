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
const MESSAGE = "66666666-6666-4666-8666-666666666666";
const ROUTER = "77777777-7777-4777-8777-777777777777";
const PIPELINE = "88888888-8888-4888-8888-888888888888";
const STAGE = "99999999-9999-4999-8999-999999999999";

/** Terça 15h BRT — dentro das DUAS janelas (anti-ban 7h-22h e agente 8h-18h). */
const TUESDAY_15_H = new Date("2026-10-06T18:00:00Z");

const TUESDAY_19_H = new Date("2026-10-06T22:00:00Z");
/** Terça 23h BRT — janela de envio FECHADA (o gate anti-ban adia antes do roteador). */
const TUESDAY_23_H = new Date("2026-10-07T02:00:00Z");

const WEDNESDAY_8_H = new Date("2026-10-07T11:00:00Z");

const WEDNESDAY_12_H = new Date("2026-10-07T15:00:00Z");

const WINDOW_8_18 = {
  timezone: "America/Sao_Paulo",
  start: "08:00",
  end: "18:00",
  weekdays: [0, 1, 2, 3, 4, 5, 6],
};

const AGENT = {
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

const OF_CUSTOMER = text("inbound", "quero um orçamento de camiseta", 3);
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

const JOB_OF_TURN = {
  id: JOB,
  organization_id: ORG,
  contact_id: CONTACT,
  kind: "inbound_turn",
  payload: {},
  attempts: 1,
  claimed_by: "w",
  claimed_at: TUESDAY_19_H,

  created_at: TUESDAY_19_H,
};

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
        return { rows: [] };
      }
      if (sql.includes("from ai_router_decisions")) {
        return { rows: decisions.length > 0 ? [{ existe: 1 }] : [] };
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
      return { rows: [] };
    }),
  };
  return { pool, decisoes: decisions, consultas: queries };
}

function logFake() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}


async function handoff(
  database: ReturnType<typeof databaseFake>,
  instant: Date,
  window: unknown,
): Promise<Error | null> {
  try {
    await runAgentTurn(
      {
        log: logFake(),
        llmCfg: {},
        crmCfg: {},
        knobs: { maxSteps: 1 },
        clock: () => instant,
      } as never,
      JOB_OF_TURN as never,
      database.pool as never,
      { workerId: "w" },
      {
        resolvedAgent: {
          config: { ...AGENT, janelaDeAtendimento: window },
          routerId: ROUTER,
          intentName: "orcamento",
          confidence: 0.9,
          outcome: "matched",
          destinationPipelineId: PIPELINE,
          destinationStageId: STAGE,
        },
        channelSessionId: CHANNEL,
        conversationId: CONVERSATION,
        inboundMessageId: MESSAGE,
        buildOpening: () => "",
      } as never,
    );
    return null;
  } catch (err) {
    return err as Error;
  }
}

/** A guarda do job (`select 1 from ai_router_decisions ... job_id = $2`). */
const queriesFromGuard = (databaseLocal: ReturnType<typeof databaseFake>): Consulta[] =>
  databaseLocal.consultas.filter((c) => c.sql.includes("select 1 from ai_router_decisions"));

beforeEach(() => {
  vi.clearAllMocks();
  spies.funis.mockResolvedValue([]);
  spies.destino.mockResolvedValue({ status: "movido" });
});

describe("turn deferred by agent window — job records ONE decision", () => {
  it("19h (agent closed) and 8h (replay): one ai_router_decisions row", async () => {
    const databaseLocal2 = databaseFake();



    const first = await handoff(databaseLocal2, TUESDAY_19_H, WINDOW_8_18);
    expect(String(first?.message)).toMatch(/outside business hours — job rescheduled to the window's opening/);
    expect(databaseLocal2.decisoes).toHaveLength(1);



    const second = await handoff(databaseLocal2, WEDNESDAY_8_H, WINDOW_8_18);
    expect(String(second?.message)).toMatch(/nonexistent organization while resolving the LLM config/);
    expect(databaseLocal2.decisoes, "o turno reagendado gravou a decisão duas vezes").toHaveLength(1);


    expect(databaseLocal2.decisoes[0]?.[7]).toBe(JOB);


    const guards = queriesFromGuard(databaseLocal2);
    expect(guards).toHaveLength(2);
    expect(guards[1]?.params).toEqual([ORG, JOB, TUESDAY_19_H]);
  });

  it("guard limits search to job creation, using the created_at index", async () => {
    const databaseLocal3 = databaseFake();

    await handoff(databaseLocal3, TUESDAY_19_H, WINDOW_8_18);



    const [guard] = queriesFromGuard(databaseLocal3);
    expect(guard?.sql).toContain("created_at >= $3");
    expect(guard?.params[2], "a guarda perdeu o limite pela criação do job").toBe(
      JOB_OF_TURN.created_at,
    );
  });

  it("card destination is not applied twice in a rescheduled turn", async () => {
    const databaseLocal4 = databaseFake();

    await handoff(databaseLocal4, TUESDAY_19_H, WINDOW_8_18);
    expect(spies.destino).toHaveBeenCalledTimes(1);

    await handoff(databaseLocal4, WEDNESDAY_8_H, WINDOW_8_18);


    expect(spies.destino, "o destino foi reaplicado na reexecução").toHaveBeenCalledTimes(1);
  });
});

describe("CONTROLS — paths recording one row still record one row", () => {
  it("normal turn (agent OPEN, 15h): one row as always", async () => {
    const databaseLocal5 = databaseFake();

    const errorLocal = await handoff(databaseLocal5, TUESDAY_15_H, WINDOW_8_18);

    expect(String(errorLocal?.message)).toMatch(/nonexistent organization while resolving the LLM config/);
    expect(databaseLocal5.decisoes).toHaveLength(1);
    expect(spies.destino).toHaveBeenCalledTimes(1);
  });

  it("22h/23h (anti-ban defers before router): one row on replay", async () => {
    const databaseLocal6 = databaseFake();

    // PASSAGEM 1 — 23h: o gate anti-ban adia ANTES do roteador. Nada é gravado,
    // então não há decisão a reusar.
    const firstLocal = await handoff(databaseLocal6, TUESDAY_23_H, null);
    expect(String(firstLocal?.message)).toMatch(/outside the anti-ban window — job rescheduled to the window's opening/);
    expect(databaseLocal6.decisoes).toHaveLength(0);


    const secondLocal = await handoff(databaseLocal6, WEDNESDAY_12_H, null);
    expect(String(secondLocal?.message)).toMatch(/nonexistent organization while resolving the LLM config/);
    expect(databaseLocal6.decisoes, "a guarda calou um turno que nunca tinha gravado").toHaveLength(1);
    expect(spies.destino).toHaveBeenCalledTimes(1);
  });
});
