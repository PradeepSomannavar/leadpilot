import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { JobRow } from "@/lib/agent-engine/queue/queue";

const ORG = "org-1";
const LEAD = "lead-1";
const CONVERSATION = "conversa-1";
const CHANNEL = "canal-1";


const FRIDAY_18_H = new Date("2026-09-18T21:00:00.000Z");
const SECOND_09_H = new Date("2026-09-21T12:00:00.000Z");

const THURSDAY_14_H = new Date("2026-09-17T17:00:00.000Z");

const FOLLOW_UP_WITH_RANGE = {
  enabled: true,
  flow_pointer_ids: [],
  send_window: { start: "09:00", end: "18:00", weekdays: [1, 2, 3, 4, 5] },
};

const chain = vi.fn(async (argsLocal: Record<string, unknown>) => ({
  status: "sent",
  outcome: { kind: "sent" },
  trace: [],
}) as unknown as Record<string, unknown>);
vi.mock("@/lib/agent-engine/guardrails/before-send", () => ({
  runBeforeSend: (args: Record<string, unknown>) => chain(args),
}));

vi.mock("@/lib/agent-engine/agent/human-handoff", () => ({ isLeadInHandoff: vi.fn(async () => false) }));

vi.mock("@/lib/agent-engine/edge/crm/get-lead-context", () => ({
  getLeadContext: vi.fn(async () => ({
    ok: true,
    context: { contact: { is_blocked: false } },
    lgpd: { isAnonymized: false, isProspecting: false, legalBasis: {} },
  })),
}));

const scheduleCronJob = vi.fn(async () => undefined);
vi.mock("@/lib/agent-engine/cron/scheduler", () => ({ scheduleCronJob }));

const boundary = {
  organization_id: ORG,
  contact_id: LEAD,
  conversation_id: CONVERSATION,
  service_revision: 1,
  demanda_id: null,
  demanda_revision: null,
};

function job(): JobRow {
  return {
    id: "job-1",
    organization_id: ORG,
    contact_id: LEAD,
    kind: "followup_turn",
    source_event_id: null,
    payload: {
      followup_enrollment_id: "11111111-1111-4111-8111-111111111111",
      node_id: "a1",
      purpose: "send_message",
      fixed_body: "oi, tudo bem?",
      service_boundary: boundary,
    },
    status: "running",
    priority: 0,
    run_after: FRIDAY_18_H,
    attempts: 1,
    max_attempts: 3,
    last_error: null,
    locked_by: "w1",
    locked_at: FRIDAY_18_H,
    created_at: FRIDAY_18_H,
  } as JobRow;
}

function fakePool() {
  const query = vi.fn(async (sql: string): Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number }> => {
    if (sql.includes("d.fechada_em::text")) return { rows: [{ ...boundary, status: "open", demanda_fechada_em: null }] };
    if (/from conversations/.test(sql)) return { rows: [{ id: CONVERSATION, channel_session_id: CHANNEL, archived_at: null }] };
    if (sql.includes("a.published_version_id")) return { rows: [{ followup: FOLLOW_UP_WITH_RANGE }], rowCount: 1 };

    if (sql.includes("select current_node_id, status from followup_enrollments")) {
      return { rows: [{ current_node_id: "a1", status: "active" }], rowCount: 1 };
    }
    if (sql.includes("select timezone from organizations")) return { rows: [{ timezone: "America/Sao_Paulo" }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
  return { query } as never;
}

function deps(now: Date) {
  const completeFollowUpTurn = vi.fn(async () => undefined);
  const d = {
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    crmCfg: {},
    llmCfg: {},
    knobs: {},
    clock: () => now,
    channel: () => ({ send: vi.fn(async () => ({ ok: true })) }),
    completeFollowupTurn: completeFollowUpTurn,
  } as never;
  return { d, completeFollowupTurn: completeFollowUpTurn };
}

let createHandler: typeof import("@/lib/agent-engine/agent/followup-turn").createFollowupTurnHandler;

beforeAll(async () => {
  ({ createFollowupTurnHandler: createHandler } = await import("@/lib/agent-engine/agent/followup-turn"));
}, 60_000);

beforeEach(() => {
  chain.mockClear();
  scheduleCronJob.mockClear();
});

describe("the follow-up track returns the postponement to the enrollment", () => {
  it("⭐ out of range: reschedule for opening AND notify enrollment at the same time", async () => {
    const { d, completeFollowupTurn: completeFollowUpTurn } = deps(FRIDAY_18_H);

    await createHandler(d)(job(), fakePool(), { workerId: "w1" });

    expect(chain, "fora da faixa o envio não pode nem chegar à cadeia").not.toHaveBeenCalled();
    expect(scheduleCronJob).toHaveBeenCalledTimes(1);
    expect(completeFollowUpTurn, "o adiamento da faixa não voltou para o enrollment").toHaveBeenCalledTimes(1);
    const entry = (completeFollowUpTurn.mock.calls[0] as unknown[])[1] as {
      nodeId: string;
      result: { kind: string; until?: Date };
    };
    expect(entry.nodeId).toBe("a1");
    expect(entry.result.kind).toBe("deferred");
    expect(entry.result.until?.toISOString()).toBe(SECOND_09_H.toISOString());
  });

  it("positive control: within the range the turn follows and reports 'sent'", async () => {
    const { d, completeFollowupTurn: completeFollowUpTurn } = deps(THURSDAY_14_H);

    await createHandler(d)(job(), fakePool(), { workerId: "w1" });

    expect(scheduleCronJob).not.toHaveBeenCalled();
    expect(chain).toHaveBeenCalledTimes(1);
    expect(completeFollowUpTurn).toHaveBeenCalledTimes(1);
    const entry = (completeFollowUpTurn.mock.calls[0] as unknown[])[1] as { result: { kind: string } };
    expect(entry.result.kind).toBe("sent");
  });
});
