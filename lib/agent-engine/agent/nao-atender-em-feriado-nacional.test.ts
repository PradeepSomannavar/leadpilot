import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const spyOfNotice = vi.hoisted(() => vi.fn());

vi.mock("@/lib/agent-engine/agent/destino-da-intencao", () => ({
  applyIntentDestination: vi.fn().mockResolvedValue({ status: "movido" }),
  routerProductPipelines: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/lib/agent-engine/agent/aviso-fora-do-horario", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/agent-engine/agent/aviso-fora-do-horario")>();
  return { ...real, sendAfterHoursNotice: spyOfNotice };
});

import { isNationalHolidayInTimeZone } from "@/lib/agent-engine/agent/feriado-nacional";
import { runAgentTurn } from "@/lib/agent-engine/agent/inbound-turn";
import {
  readClosedOnNationalHoliday,
  msUntilWindowOpens,
  msUntilWindowOpensSkippingHolidays,
  type CustomerServiceWindow,
} from "@/lib/agent-engine/agent/janela-de-atendimento";
import { versionPatchSchema } from "@/lib/ai/agents/validation";

const TIME = 60 * 60_000;


const WINDOW: CustomerServiceWindow = {
  timezone: "America/Sao_Paulo",
  start: "08:00",
  end: "18:00",
  weekdays: [1, 2, 3, 4, 5],
};

const isHoliday = (instant: Date) => isNationalHolidayInTimeZone(instant, WINDOW.timezone);


const ALL_SOULS_DAY_10_H = new Date("2026-11-02T13:00:00.000Z");

const ALL_SOULS_DAY_06_H = new Date("2026-11-02T09:00:00.000Z");

const SUNDAY_BEFORE_OF_ALL_SOULS_DAY_20_H = new Date("2026-11-01T23:00:00.000Z");

const TUESDAY_10_H = new Date("2026-11-03T13:00:00.000Z");

const TUESDAY_20_H = new Date("2026-11-03T23:00:00.000Z");

const AWARENESS_BLACK_10_H = new Date("2026-11-20T13:00:00.000Z");

const CARNIVAL_SECOND_10_H = new Date("2027-02-08T13:00:00.000Z");

describe("msAteAJanelaAbrirPulandoFeriado — next BUSINESS day in the window", () => {
  it("holiday within hours: waits for next-day opening (All Souls' Day 10h → Tuesday 8h)", () => {
    expect(msUntilWindowOpensSkippingHolidays(WINDOW, ALL_SOULS_DAY_10_H, isHoliday)).toBe(22 * TIME);

    expect(msUntilWindowOpens(WINDOW, ALL_SOULS_DAY_10_H)).toBeNull();
  });

  it("holiday before opening: skips holiday opening (All Souls' Day 6h → Tuesday 8h)", () => {
    expect(msUntilWindowOpensSkippingHolidays(WINDOW, ALL_SOULS_DAY_06_H, isHoliday)).toBe(26 * TIME);
  });

  it("holiday eve: skips Monday opening (Sunday 20h → Tuesday 8h)", () => {
    expect(msUntilWindowOpensSkippingHolidays(WINDOW, SUNDAY_BEFORE_OF_ALL_SOULS_DAY_20_H, isHoliday)).toBe(36 * TIME);
  });

  it("Friday holiday: next business day is Monday (20/11 10h → 23/11 8h)", () => {
    expect(msUntilWindowOpensSkippingHolidays(WINDOW, AWARENESS_BLACK_10_H, isHoliday)).toBe(70 * TIME);
  });

  it("consecutive Carnival holidays: Monday 10h → Wednesday 8h", () => {
    expect(msUntilWindowOpensSkippingHolidays(WINDOW, CARNIVAL_SECOND_10_H, isHoliday)).toBe(46 * TIME);
  });

  it("ordinary business day: identical to the weekly window", () => {
    expect(msUntilWindowOpensSkippingHolidays(WINDOW, TUESDAY_10_H, isHoliday)).toBeNull();
    expect(msUntilWindowOpensSkippingHolidays(WINDOW, TUESDAY_20_H, isHoliday)).toBe(msUntilWindowOpens(WINDOW, TUESDAY_20_H));
    expect(msUntilWindowOpensSkippingHolidays(WINDOW, TUESDAY_20_H, isHoliday)).toBe(12 * TIME);
  });

  it("a rule that never sees holidays matches the weekly window, even on holidays", () => {
    const never = () => false;
    for (const instantLocal of [ALL_SOULS_DAY_10_H, ALL_SOULS_DAY_06_H, SUNDAY_BEFORE_OF_ALL_SOULS_DAY_20_H, TUESDAY_20_H]) {
      expect(msUntilWindowOpensSkippingHolidays(WINDOW, instantLocal, never)).toBe(msUntilWindowOpens(WINDOW, instantLocal));
    }
  });

  it("a rule that sees every day as a holiday fails OPEN to the weekly window, never silences", () => {
    const always = () => true;
    expect(msUntilWindowOpensSkippingHolidays(WINDOW, TUESDAY_10_H, always)).toBe(msUntilWindowOpens(WINDOW, TUESDAY_10_H));
  });
});

describe("trigger_config option — disabled by default", () => {
  const config = (bh: Record<string, unknown> | null) => ({ filters: { business_hours: bh } });

  it("only `true` enables it; absent, false, wrong type or missing hours means DISABLED", () => {
    expect(readClosedOnNationalHoliday(config({ ...WINDOW, fechado_em_feriado_nacional: true }))).toBe(true);
    expect(readClosedOnNationalHoliday(config({ ...WINDOW }))).toBe(false);
    expect(readClosedOnNationalHoliday(config({ ...WINDOW, fechado_em_feriado_nacional: false }))).toBe(false);
    expect(readClosedOnNationalHoliday(config({ ...WINDOW, fechado_em_feriado_nacional: "true" }))).toBe(false);
    expect(readClosedOnNationalHoliday(config(null))).toBe(false);
    expect(readClosedOnNationalHoliday(null)).toBe(false);
    expect(readClosedOnNationalHoliday("lixo")).toBe(false);
  });

  it("version-saving API PRESERVES the option; Zod does not discard it", () => {
    const parsed = versionPatchSchema.safeParse({
      trigger_config: { filters: { business_hours: { ...WINDOW, fechado_em_feriado_nacional: true } } },
    });

    expect(parsed.success).toBe(true);
    expect(readClosedOnNationalHoliday(parsed.data?.trigger_config)).toBe(true);
  });

  it("API rejects non-boolean values", () => {
    const parsed = versionPatchSchema.safeParse({
      trigger_config: { filters: { business_hours: { ...WINDOW, fechado_em_feriado_nacional: "sim" } } },
    });

    expect(parsed.success).toBe(false);
  });
});



const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const CHANNEL = "44444444-4444-4444-8444-444444444444";
const JOB = "55555555-5555-4555-8555-555555555555";
const MESSAGE = "66666666-6666-4666-8666-666666666666";

const NOTICE = "Nosso atendimento funciona de segunda a sexta, das 8h às 18h.";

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
  janelaDeAtendimento: WINDOW,
  avisoForaDoHorario: NOTICE,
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

interface Consulta {
  sql: string;
  params: unknown[];
}

const isReschedule = (sql: string) => /update job_queue\s+set status = 'pending'/.test(sql);

function databaseFake(instantLocal2: Date, countryLocal: string | null = null) {
  const queries: Consulta[] = [];
  const ofCustomer = {
    direction: "inbound",
    type: "text",
    body: "vocês abrem hoje?",
    media_url: null,
    media_storage_path: null,
    media_mime: null,
    media_derived_text: null,
    sent_at: new Date(instantLocal2.getTime() - 2_000),
  };
  const pool = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params: params ?? [] });
      if (/select country from organizations where id = \$1/.test(sql)) return { rows: [{ country: countryLocal }] };
      if (/from contacts where organization_id = \$1 and id = \$2/.test(sql)) {
        return { rows: [ROW_OF_CONTACT] };
      }
      if (sql.includes("from messages") && /and id = \$3/.test(sql)) return { rows: [ofCustomer] };
      if (sql.includes("from messages") && sql.includes("media_mime")) return { rows: [ofCustomer] };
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
  instantLocal3: Date,
  notServeInHolidayNational: boolean | undefined,
): Promise<Error | null> {
  vi.setSystemTime(instantLocal3);
  try {
    await runAgentTurn(
      {
        log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        llmCfg: {},
        crmCfg: {},
        knobs: { maxSteps: 1 },
        clock: () => instantLocal3,
      } as never,
      {
        id: JOB,
        organization_id: ORG,
        contact_id: CONTACT,
        kind: "inbound_turn",
        payload: { inbound_message_id: MESSAGE },
        attempts: 1,
        claimed_by: "w",
        claimed_at: instantLocal3,
        created_at: new Date(instantLocal3.getTime() - 60_000),
      } as never,
      database.pool as never,
      { workerId: "w" },
      {
        resolvedAgent: {
          config: { ...AGENT, naoAtenderEmFeriadoNacional: notServeInHolidayNational },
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

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  spyOfNotice.mockResolvedValue({ enviar: true, texto: NOTICE });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("option DISABLED (default) — holidays are ordinary days", () => {
  it.each([undefined, false])("value %s: All Souls' Day 10h, AI serves, with no deferral or notice", async (option) => {
    const databaseLocal = databaseFake(ALL_SOULS_DAY_10_H);

    const errorLocal = await turn(databaseLocal, ALL_SOULS_DAY_10_H, option);

    expect(String(errorLocal?.message)).toMatch(/nonexistent organization while resolving the LLM config/);
    expect(reschedules(databaseLocal)).toHaveLength(0);
    expect(spyOfNotice).not.toHaveBeenCalled();
  });
});

describe("option ENABLED — holidays are closed days", () => {
  it("All Souls' Day 10h: sends notice AND waits until Tuesday 8h", async () => {
    const databaseLocal2 = databaseFake(ALL_SOULS_DAY_10_H);

    const errorLocal2 = await turn(databaseLocal2, ALL_SOULS_DAY_10_H, true);

    expect(errorLocal2?.name).toBe("job_settled");
    expect(String(errorLocal2?.message)).toMatch(/outside business hours — job rescheduled to the window's opening/);
    const [r] = reschedules(databaseLocal2);
    expect(reschedules(databaseLocal2)).toHaveLength(1);
    expect(r?.params[0]).toBe(JOB);
    expect(r?.params[2], "o turno não esperou o próximo dia útil").toBe(22 * TIME);


    expect(spyOfNotice).toHaveBeenCalledTimes(1);
    expect(spyOfNotice.mock.calls[0]?.[1]).toMatchObject({
      texto: NOTICE,
      agora: ALL_SOULS_DAY_10_H,
      ehFeriadoNacional: true,
    });
  });

  it("ordinary business day (Tuesday 10h): unchanged AI service without a notice", async () => {
    const databaseLocal3 = databaseFake(TUESDAY_10_H);

    const errorLocal3 = await turn(databaseLocal3, TUESDAY_10_H, true);

    expect(String(errorLocal3?.message)).toMatch(/nonexistent organization while resolving the LLM config/);
    expect(reschedules(databaseLocal3)).toHaveLength(0);
    expect(spyOfNotice).not.toHaveBeenCalled();
  });

  it("organization outside Brazil: Brazilian holidays do not close the agent", async () => {
    const databaseLocal4 = databaseFake(ALL_SOULS_DAY_10_H, "PT");

    const errorLocal4 = await turn(databaseLocal4, ALL_SOULS_DAY_10_H, true);

    expect(String(errorLocal4?.message)).toMatch(/nonexistent organization while resolving the LLM config/);
    expect(reschedules(databaseLocal4)).toHaveLength(0);
    expect(spyOfNotice).not.toHaveBeenCalled();
  });
});
