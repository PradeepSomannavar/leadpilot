import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { JobRow } from "@/lib/agent-engine/queue/queue";
import type { SpinningKnobs } from "@/lib/agent-engine/spinning/defaults";

const ORG = "org-1";
const LEAD = "lead-1";
const CONVERSATION = "conversa-1";
const CHANNEL = "canal-1";
const ENROLLMENT = "11111111-1111-4111-8111-111111111111";


const NOW = new Date("2026-11-12T13:00:00.000Z");

const A = "Oi Ana, separamos uma condição especial para você e para a sua equipe.";
const B = "Ana, o time liberou uma condição especial e eu queria te contar hoje.";
const C = "Passando para falar da condição que abrimos: ela vale até sexta, Ana.";

const KNOBS: SpinningKnobs = {
  windowSize: 20,
  similarityThreshold: 0.8,
  repetitionThreshold: 2,
  allowlistMaxLength: 12,
  allowlistPatterns: [],
};

const { janelaDeCopias: windowOfCopias } = vi.hoisted(() => ({
  janelaDeCopias: { textos: [] as string[] },
}));

function windowCurrent() {
  return windowOfCopias.textos.map((text) => {
    const normalizedText = text.toLowerCase().replace(/\s+/g, " ").trim();
    return { normalizedText, normalizedHash: `hash:${normalizedText}` };
  });
}

vi.mock("@/lib/agent-engine/spinning/store", () => ({
  loadSpinningKnobs: vi.fn(async () => KNOBS),
  loadRecentCopies: vi.fn(async () => windowCurrent()),
  recordCopy: vi.fn(async () => undefined),
}));

const WINDOW_OPEN = { status: "sent", outcome: { kind: "sent" }, trace: [] };
const chain = vi.fn(async (argsLocal: Record<string, unknown>) => WINDOW_OPEN as unknown as Record<string, unknown>);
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

function job(payload: Record<string, unknown>): JobRow {
  return {
    id: "job-1",
    organization_id: ORG,
    contact_id: LEAD,
    kind: "followup_turn",
    source_event_id: null,
    payload: { ...payload, service_boundary: boundary },
    status: "running",
    priority: 0,
    run_after: NOW,
    attempts: 1,
    max_attempts: 3,
    last_error: null,
    locked_by: "w1",
    locked_at: NOW,
    created_at: NOW,
  } as JobRow;
}


let adiamentosPrevious = 0;

function fakePool() {
  const query = vi.fn(async (sql: string): Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number }> => {
    if (sql.includes("d.fechada_em::text")) return { rows: [{ ...boundary, status: "open", demanda_fechada_em: null }] };
    if (/from conversations/.test(sql)) return { rows: [{ id: CONVERSATION, channel_session_id: CHANNEL, archived_at: null }] };
    if (sql.includes("select current_node_id, status from followup_enrollments")) {
      return { rows: [{ current_node_id: "a1", status: "active" }], rowCount: 1 };
    }

    if (sql.includes("followup_enrollment_events") && /action_deferred/.test(sql)) {
      return { rows: [{ n: adiamentosPrevious }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  return { query } as never;
}

const PAYLOAD = {
  followup_enrollment_id: ENROLLMENT,
  node_id: "a1",
  purpose: "send_message",
  fixed_body: A,
  fixed_variacoes: [A, B, C],
};

let createHandler: typeof import("@/lib/agent-engine/agent/followup-turn").createFollowupTurnHandler;

beforeAll(async () => {
  ({ createFollowupTurnHandler: createHandler } = await import("@/lib/agent-engine/agent/followup-turn"));
}, 60_000);

beforeEach(() => {
  chain.mockReset();
  chain.mockImplementation(async () => WINDOW_OPEN as unknown as Record<string, unknown>);
  scheduleCronJob.mockClear();
  windowOfCopias.textos = [];
  adiamentosPrevious = 0;
});

function depsWithCallback() {
  const completeFollowUpTurn = vi.fn(async () => undefined);
  const deps = {
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },


    clock: () => new Date(NOW),
    crmCfg: {},
    llmCfg: {},
    knobs: {},
    channel: () => ({ send: vi.fn(async () => ({ ok: true })) }),
    completeFollowupTurn: completeFollowUpTurn,
  } as never;
  return { deps, completeFollowupTurn: completeFollowUpTurn };
}

function bodyThatArrivedInChain(): string {
  expect(chain).toHaveBeenCalledTimes(1);
  return (chain.mock.calls[0]?.[0] as { body: string }).body;
}

function outcome(completeFollowUpTurn: ReturnType<typeof vi.fn>) {
  expect(completeFollowUpTurn).toHaveBeenCalledTimes(1);
  return (completeFollowUpTurn.mock.calls[0] as unknown[])[1] as {
    result: { kind: string; until?: Date; reason?: string };
  };
}

describe("#4429 — the chosen wording looks at the repeat window", () => {
  it("⭐ clean window: the favorite one comes out of the rotation, today's byte by byte", async () => {
    const { deps, completeFollowupTurn: completeFollowUpTurn } = depsWithCallback();

    await createHandler(deps)(job(PAYLOAD), fakePool(), { workerId: "w1" });

    expect(bodyThatArrivedInChain()).toBe(A);
    expect(outcome(completeFollowUpTurn).result.kind).toBe("sent");
  });

  it("⭐ the favorite is vetoed out the window: the essay that does NOT collide comes out", async () => {

    windowOfCopias.textos = [A, A];
    const { deps, completeFollowupTurn: completeFollowUpTurn } = depsWithCallback();

    await createHandler(deps)(job(PAYLOAD), fakePool(), { workerId: "w1" });

    const body = bodyThatArrivedInChain();
    expect(body).not.toBe(A);
    expect([B, C]).toContain(body);
    expect(outcome(completeFollowUpTurn).result.kind).toBe("sent");
  });

  it("⭐ ALL essays collide: the step is DELAYED, not skipped", async () => {
    windowOfCopias.textos = [A, A, B, B, C, C];
    const { deps, completeFollowupTurn: completeFollowUpTurn } = depsWithCallback();

    await createHandler(deps)(job(PAYLOAD), fakePool(), { workerId: "w1" });


    expect(chain).not.toHaveBeenCalled();
    const entry = outcome(completeFollowUpTurn);
    expect(entry.result.kind).toBe("deferred");
    expect(entry.result.reason).toBe("mass_identical");
    expect(entry.result.until?.toISOString()).toBe(new Date(NOW.getTime() + 3_600_000).toISOString());


    expect(scheduleCronJob).toHaveBeenCalledTimes(1);
  });

  it("⭐ the CHAIN veto by repetition (race between choice and submission) also postpones", async () => {

    chain.mockImplementation(async () => ({
      status: "vetoed",
      code: "mass_identical",
      trace: [],
    }) as unknown as Record<string, unknown>);
    const { deps, completeFollowupTurn: completeFollowUpTurn } = depsWithCallback();

    await createHandler(deps)(job({ ...PAYLOAD, fixed_variacoes: undefined }), fakePool(), { workerId: "w1" });

    const entry = outcome(completeFollowUpTurn);
    expect(entry.result.kind).toBe("deferred");
    expect(entry.result.reason).toBe("mass_identical");
    expect(scheduleCronJob).toHaveBeenCalledTimes(1);
  });

  it("after three postponements by repetition the step CLOSES, as today", async () => {
    adiamentosPrevious = 3;

    windowOfCopias.textos = [A, A, B, B, C, C];
    const { deps, completeFollowupTurn: completeFollowUpTurn } = depsWithCallback();

    await createHandler(deps)(job(PAYLOAD), fakePool(), { workerId: "w1" });

    expect(outcome(completeFollowUpTurn).result.kind).toBe("skipped");
  });

  it("positive control: closed window continues to delay as before (#3103)", async () => {
    chain.mockImplementation(async () => ({
      status: "vetoed",
      code: "outside_window",
      nextAllowedAt: new Date(NOW.getTime() + 6 * 3_600_000),
      trace: [],
    }) as unknown as Record<string, unknown>);
    const { deps, completeFollowupTurn: completeFollowUpTurn } = depsWithCallback();

    await createHandler(deps)(job(PAYLOAD), fakePool(), { workerId: "w1" });

    const entry = outcome(completeFollowUpTurn);
    expect(entry.result.kind).toBe("deferred");
    expect(entry.result.reason).toBe("outside_window");
  });
});
