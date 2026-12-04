import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/agent-engine/agent/destino-da-intencao", () => ({
  aplicaDestinoDaIntencao: vi.fn().mockResolvedValue({ status: "movido" }),
  funisDeProdutoDoRoteador: vi.fn().mockResolvedValue([]),
}));

import { runAgentTurn } from "@/lib/agent-engine/agent/inbound-turn";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const CHANNEL = "44444444-4444-4444-8444-444444444444";
const JOB = "55555555-5555-4555-8555-555555555555";
const MESSAGE = "66666666-6666-4666-8666-666666666666";

/** Terça 15h BRT — dentro da janela anti-ban. */
const NOW = new Date("2026-10-06T18:00:00Z");
const PAUSE_MS = 300_000;

const REPLY_OF_TURN_IN_PROGRESS = new Date(NOW.getTime() - 5_000);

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
  janelaDeAtendimento: null,
};

const OF_CUSTOMER = {
  direction: "inbound",
  type: "text",
  body: "e o prazo de entrega?",
  media_url: null,
  media_storage_path: null,
  media_mime: null,
  media_derived_text: null,
  sent_at: new Date(NOW.getTime() - 2_000),
};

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
  payload: { inbound_message_id: MESSAGE },
  attempts: 1,
  claimed_by: "w",
  claimed_at: NOW,
  created_at: new Date(NOW.getTime() - 60_000),
};

interface Consulta {
  sql: string;
  params: unknown[];
}

const isLastReplyFromAi = (sql: string) => sql.includes("sent_via = 'ai'") && sql.includes("max(created_at)");
const isReschedule = (sql: string) => /update job_queue\s+set status = 'pending'/.test(sql);

function databaseFake(lastReplyFromAi: Date | null) {
  const queries: Consulta[] = [];
  const pool = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params: params ?? [] });
      if (isLastReplyFromAi(sql)) return { rows: [{ em: lastReplyFromAi }] };
      if (/from contacts where organization_id = \$1 and id = \$2/.test(sql)) {
        return { rows: [ROW_OF_CONTACT] };
      }
      if (sql.includes("from messages") && /and id = \$3/.test(sql)) return { rows: [OF_CUSTOMER] };
      if (sql.includes("from messages") && sql.includes("media_mime")) return { rows: [OF_CUSTOMER] };
      if (sql.includes("playbook_pointers")) {
        return { rows: [{ layer: "platform", version_id: "v1", content: "plataforma" }] };
      }
      return { rows: [] };
    }),
  };
  return { pool, consultas: queries };
}

async function turn(
  database: ReturnType<typeof databaseFake>,
  instant: Date,
  pauseMs: number | null,
): Promise<Error | null> {
  try {
    await runAgentTurn(
      {
        log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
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
          config: { ...AGENT, replyMinIntervalMs: pauseMs },
          routerId: null,
          intentName: null,
          confidence: null,
          outcome: "default",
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

const reschedules = (b: ReturnType<typeof databaseFake>) => b.consultas.filter((c) => isReschedule(c.sql));
const measurements = (b: ReturnType<typeof databaseFake>) => b.consultas.filter((c) => isLastReplyFromAi(c.sql));

beforeEach(() => vi.clearAllMocks());

describe("pause between replies — rechecked during the turn", () => {
  it("a message arriving during a turn reschedules the job to last reply + pause", async () => {
    const databaseLocal = databaseFake(REPLY_OF_TURN_IN_PROGRESS);

    const errorLocal = await turn(databaseLocal, NOW, PAUSE_MS);

    expect(errorLocal?.name).toBe("job_settled");
    expect(String(errorLocal?.message)).toMatch(/minimum interval between replies — job rescheduled/);

    expect(measurements(databaseLocal)).toHaveLength(1);
    expect(measurements(databaseLocal)[0]?.params).toEqual([ORG, CONVERSATION]);

    const [r] = reschedules(databaseLocal);
    expect(reschedules(databaseLocal)).toHaveLength(1);
    expect(r?.params[0]).toBe(JOB);
    expect(r?.params[2], "o turno não esperou a pausa").toBe(PAUSE_MS - 5_000);
  });

  it("rescheduling loses neither the message nor an attempt", async () => {
    const databaseLocal2 = databaseFake(REPLY_OF_TURN_IN_PROGRESS);

    await turn(databaseLocal2, NOW, PAUSE_MS);

    const [r] = reschedules(databaseLocal2);


    expect(r?.sql).toContain("attempts = greatest(attempts - 1, 0)");
    expect(r?.params[5], "o reagendamento reescreveu o payload").toBeNull();

    expect(databaseLocal2.consultas.some((c) => /insert into messages/i.test(c.sql))).toBe(false);
    expect(databaseLocal2.consultas.some((c) => /status = '(cancelled|dead|done)'/.test(c.sql))).toBe(false);


    const after = databaseFake(REPLY_OF_TURN_IN_PROGRESS);
    const errorLocal2 = await turn(after, new Date(REPLY_OF_TURN_IN_PROGRESS.getTime() + PAUSE_MS + 1_000), PAUSE_MS);
    expect(String(errorLocal2?.message)).toMatch(/nonexistent organization while resolving the LLM config/);
    expect(reschedules(after)).toHaveLength(0);
    const read = after.consultas.find((c) => c.sql.includes("from messages") && /and id = \$3/.test(c.sql));
    expect(read?.params).toContain(MESSAGE);
  });

  it("elapsed pause: measures without rescheduling and replies", async () => {
    const databaseLocal3 = databaseFake(new Date(NOW.getTime() - PAUSE_MS - 1));

    const errorLocal3 = await turn(databaseLocal3, NOW, PAUSE_MS);

    expect(String(errorLocal3?.message)).toMatch(/nonexistent organization while resolving the LLM config/);
    expect(measurements(databaseLocal3)).toHaveLength(1);
    expect(reschedules(databaseLocal3)).toHaveLength(0);
  });
});

describe("CONTROLS — empty or zero field retains current behavior", () => {
  it.each([0, null])("pause %s: no extra query and no rescheduling", async (pause) => {
    const databaseLocal4 = databaseFake(REPLY_OF_TURN_IN_PROGRESS);

    const errorLocal4 = await turn(databaseLocal4, NOW, pause);

    expect(String(errorLocal4?.message)).toMatch(/nonexistent organization while resolving the LLM config/);
    expect(measurements(databaseLocal4)).toHaveLength(0);
    expect(reschedules(databaseLocal4)).toHaveLength(0);
  });
});
