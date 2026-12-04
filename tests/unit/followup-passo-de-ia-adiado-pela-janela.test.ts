import { beforeAll, describe, expect, it, vi } from "vitest";

import type { JobRow } from "@/lib/agent-engine/queue/queue";

const ORG = "org-1";
const CONTACT = "contact-1";
const CONVERSATION = "conversa-1";
const CHANNEL = "canal-1";

vi.mock("@/lib/agent-engine/guardrails/before-send", () => ({ runBeforeSend: vi.fn() }));
vi.mock("@/lib/agent-engine/agent/human-handoff", () => ({ isLeadInHandoff: vi.fn(async () => false) }));
vi.mock("@/lib/agent-engine/edge/crm/get-lead-context", () => ({
  getLeadContext: vi.fn(async () => ({
    ok: true,
    context: { contact: { is_blocked: false } },
    lgpd: { isAnonymized: false, isProspecting: false, legalBasis: {} },
  })),
}));
const runAgentTurn = vi.fn(async () => undefined);
vi.mock("@/lib/agent-engine/agent/inbound-turn", async (original) => ({
  ...(await original<typeof import("@/lib/agent-engine/agent/inbound-turn")>()),
  runAgentTurn,
}));
vi.mock("@/lib/agent-engine/edge/crm/send-ledger", () => ({
  resultadoDoEnvioDoFollowup: vi.fn(async () => ({ kind: "sent" })),
}));


const KNOBS = {
  throttle_ms: null,
  jitter_max_ms: 0,
  window_start_hour: 9,
  window_end_hour: 18,
  resposta_start_hour: 0,
  resposta_end_hour: 24,
  allow_sunday: true,
  prospeccao_dias: null,
  timezone: null,
  warmup_daily_caps: null,
  number_activated_at: null,
  org_timezone: "America/Recife",
};

function fakePool() {
  const sqls: string[] = [];
  const query = vi.fn(async (sql: string): Promise<{ rows: Array<Record<string, unknown>>; rowCount: number }> => {
    sqls.push(sql);
    const r = (rows: Array<Record<string, unknown>>) => ({ rows, rowCount: rows.length });
    if (sql.includes("d.fechada_em::text")) {
      return r([
        {
          organization_id: ORG,
          contact_id: CONTACT,
          conversation_id: CONVERSATION,
          service_revision: 1,
          demanda_id: null,
          demanda_revision: null,
          status: "open",
          demanda_fechada_em: null,
        },
      ]);
    }
    if (sql.includes("select current_node_id, status from followup_enrollments")) {
      return r([{ current_node_id: "passo", status: "active" }]);
    }
    if (sql.includes("left join channel_knobs")) return r([KNOBS]);
    if (/insert into cron_jobs/i.test(sql)) return r([{ id: "cron-1" }]);
    if (/from conversations/.test(sql)) {
      return r([{ id: CONVERSATION, channel_session_id: CHANNEL, archived_at: null }]);
    }
    return r([]);
  });
  return { pool: { query } as never, sqls };
}

function job(): JobRow {
  return {
    id: "job-1",
    organization_id: ORG,
    contact_id: CONTACT,
    kind: "followup_turn",
    source_event_id: null,
    payload: {
      followup_enrollment_id: "11111111-1111-4111-8111-111111111111",
      node_id: "passo",
      purpose: "send_message",
      prompt_hint: "Retome a conversa no próximo dia útil.",
      service_boundary: {
        organization_id: ORG,
        contact_id: CONTACT,
        conversation_id: CONVERSATION,
        service_revision: 1,
        demanda_id: null,
        demanda_revision: null,
      },
    },
    status: "running",
    priority: 0,
    run_after: new Date(),
    attempts: 1,
    max_attempts: 3,
    last_error: null,
    locked_by: "w1",
    locked_at: new Date(),
    created_at: new Date(),
  } as JobRow;
}

function deps(now: Date) {
  const completeFollowUpTurn = vi.fn(async (poolLocal: unknown, input: Record<string, unknown>) => undefined);
  const d = {
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    crmCfg: {},
    llmCfg: {},
    knobs: {},
    clock: () => now,
    channel: () => ({ send: vi.fn() }),
    completeFollowupTurn: completeFollowUpTurn,
  } as never;
  return { d, completeFollowupTurn: completeFollowUpTurn };
}

describe("flow AI step outside anti-ban window (#3103)", () => {
  let createHandler: typeof import("@/lib/agent-engine/agent/followup-turn").createFollowupTurnHandler;

  beforeAll(async () => {
    ({ createFollowupTurnHandler: createHandler } = await import("@/lib/agent-engine/agent/followup-turn"));
  }, 60_000);

  it("⭐ 9:02 pm in Recife (9am–6pm window): does not run the AI, reschedules and returns the postponement to the enrollment", async () => {
    runAgentTurn.mockClear();
    const now = new Date("2026-10-20T00:02:04.000Z");
    const { d, completeFollowupTurn: completeFollowUpTurn } = deps(now);
    const { pool, sqls } = fakePool();

    await createHandler(d)(job(), pool, { workerId: "w1" });

    expect(runAgentTurn).not.toHaveBeenCalled();
    expect(sqls.some((s) => /insert into cron_jobs/i.test(s)), "o job não foi reagendado para a abertura").toBe(true);
    expect(completeFollowUpTurn).toHaveBeenCalledTimes(1);
    expect(completeFollowUpTurn.mock.calls[0]![1]).toMatchObject({
      nodeId: "passo",
      result: { kind: "deferred", until: new Date("2026-10-20T12:00:00.000Z"), reason: "outside_window" },
    });
  });

  it("Within the window (10am in Recife) the AI shift runs as before", async () => {
    runAgentTurn.mockClear();
    const now = new Date("2026-10-20T13:00:00.000Z");
    const { d, completeFollowupTurn: completeFollowUpTurn } = deps(now);
    const { pool } = fakePool();

    await createHandler(d)(job(), pool, { workerId: "w1" });

    expect(runAgentTurn).toHaveBeenCalledTimes(1);
    expect(completeFollowUpTurn.mock.calls[0]![1]).toMatchObject({ result: { kind: "sent" } });
  });
});
