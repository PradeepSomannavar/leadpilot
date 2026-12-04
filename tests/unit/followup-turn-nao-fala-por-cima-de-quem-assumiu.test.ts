import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { JobRow } from "@/lib/agent-engine/queue/queue";

const runBeforeSend = vi.fn(async (args: Record<string, unknown>) => {
  await (args.send as (b: string) => Promise<unknown>)(args.body as string);
  return { status: "sent", outcome: { kind: "sent" }, trace: [] };
});
vi.mock("@/lib/agent-engine/guardrails/before-send", () => ({ runBeforeSend }));
vi.mock("@/lib/agent-engine/agent/human-handoff", () => ({ isLeadInHandoff: vi.fn(async () => false) }));
vi.mock("@/lib/agent-engine/edge/crm/get-lead-context", () => ({
  getLeadContext: vi.fn(async () => ({
    ok: true,
    context: { contact: { is_blocked: false } },
    lgpd: { isAnonymized: false, isProspecting: false, legalBasis: {} },
  })),
}));
vi.mock("@/lib/agent-engine/agent/inbound-turn", async (original) => ({
  ...(await original<typeof import("@/lib/agent-engine/agent/inbound-turn")>()),
  runAgentTurn: vi.fn(async () => undefined),
}));
vi.mock("@/lib/agent-engine/edge/crm/send-ledger", () => ({
  resultadoDoEnvioDoFollowup: vi.fn(async () => ({ kind: "sent" })),
}));

let state = "active";
type Outcome = { kind: "adiada"; ate: Date } | { kind: "cancelada" } | null;
const applyPersonInCommandToShift = vi.fn(async (pool: unknown, target: unknown, now: unknown): Promise<Outcome> => null);
vi.mock("@/lib/followup/pessoa-no-comando-no-turno", () => ({ aplicarPessoaNoComandoAoTurno: applyPersonInCommandToShift }));

const ORG = "org-1";
const LEAD = "lead-1";
const CONVERSATION = "conversa-1";
const REGISTRATION = "11111111-1111-4111-8111-111111111111";
const IN = "passo";
const boundary = {
  organization_id: ORG,
  contact_id: LEAD,
  conversation_id: CONVERSATION,
  service_revision: 1,
  demanda_id: null,
  demanda_revision: null,
};

function job(purpose = "send_message"): JobRow {
  return {
    id: "job-1",
    organization_id: ORG,
    contact_id: LEAD,
    kind: "followup_turn",
    source_event_id: null,
    payload: {
      followup_enrollment_id: REGISTRATION,
      node_id: IN,
      source_step_key: `${IN}:1`,
      purpose,
      fixed_body: "Oi! Passando para retomar.",
      service_boundary: boundary,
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

let inserts: string[] = [];
let crons: Array<{ next_run_at: unknown }> = [];
function fakePool() {
  const query = vi.fn(async (sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }> => {
    if (/insert into followup_enrollment_events/.test(sql)) {
      inserts.push(sql);
      return { rows: [] };
    }
    if (/insert into cron_jobs/.test(sql)) {
      const row = { next_run_at: params?.[8] };
      crons.push(row);
      return { rows: [row] };
    }
    if (sql.includes("d.fechada_em::text")) return { rows: [{ ...boundary, status: "open", demanda_fechada_em: null }] };
    if (/from conversations/.test(sql)) return { rows: [{ id: CONVERSATION, channel_session_id: "canal-1", archived_at: null }] };
    if (/from followup_enrollments/.test(sql) && !/left join ai_agents/.test(sql))
      return { rows: [{ current_node_id: IN, status: state }] };
    return { rows: [] };
  });
  return { query } as never;
}

function deps() {
  const send = vi.fn(async () => ({ ok: true }));
  const completeFollowUpTurn = vi.fn(async (pool: unknown, input: unknown) => undefined);
  const d = {
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    crmCfg: {},
    llmCfg: {},
    knobs: {},
    channel: () => ({ send }),
    completeFollowupTurn: completeFollowUpTurn,
  } as never;
  return { d, send, completeFollowupTurn: completeFollowUpTurn };
}

let createHandler: typeof import("@/lib/agent-engine/agent/followup-turn").createFollowupTurnHandler;
beforeAll(async () => {
  ({ createFollowupTurnHandler: createHandler } = await import("@/lib/agent-engine/agent/followup-turn"));
}, 60_000);

beforeEach(() => {
  state = "active";
  inserts = [];
  crons = [];
  runBeforeSend.mockClear();
  applyPersonInCommandToShift.mockReset();
  applyPersonInCommandToShift.mockImplementation(async () => null);
});

describe("the flow shift in front of a person in charge of the conversation", () => {
  it("asks who is in charge BEFORE sending, by contact and shift node", async () => {
    const { d } = deps();
    await createHandler(d)(job(), fakePool(), { workerId: "w1" });
    expect(applyPersonInCommandToShift).toHaveBeenCalledTimes(1);
    expect(applyPersonInCommandToShift.mock.calls[0]![1]).toEqual({
      organizationId: ORG,
      enrollmentId: REGISTRATION,
      nodeId: IN,
      contactId: LEAD,
      passoDeTexto: true,
    });
  });

  it("AI step (without ready text or model): warns that it is NOT a text step — the flow option does not release it", async () => {
    applyPersonInCommandToShift.mockImplementation(async () => ({ kind: "adiada", ate: new Date("2026-10-08T21:00:00.000Z") }));
    const { d } = deps();
    const withoutText = job();
    delete (withoutText.payload as Record<string, unknown>).fixed_body;
    await createHandler(d)(withoutText, fakePool(), { workerId: "w1" });
    expect(applyPersonInCommandToShift).toHaveBeenCalledTimes(1);
    expect(applyPersonInCommandToShift.mock.calls[0]![1]).toMatchObject({ passoDeTexto: false });
  });

  it("⭐ postponed (someone took over, pause policy): nothing happens, the job comes back scheduled and enrollment knows about the postponement", async () => {
    const until = new Date("2026-10-08T21:00:00.000Z");
    applyPersonInCommandToShift.mockImplementation(async () => ({ kind: "adiada", ate: until }));
    const { d, send, completeFollowupTurn: completeFollowUpTurn } = deps();
    await createHandler(d)(job(), fakePool(), { workerId: "w1" });
    expect(runBeforeSend, "o passo do fluxo falou por cima de quem assumiu a conversa").not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(crons).toHaveLength(1);
    expect(completeFollowUpTurn).toHaveBeenCalledTimes(1);
    expect(completeFollowUpTurn.mock.calls[0]![1]).toMatchObject({
      enrollmentId: REGISTRATION,
      nodeId: IN,
      result: { kind: "deferred", until: until, reason: "pessoa_no_comando" },
    });
    expect(inserts, "adiar não é pausar: nada de turn_discarded").toHaveLength(0);
  });

  it("canceled (cancel policy): nothing leaves and there is no trace — there will be no resumption", async () => {
    applyPersonInCommandToShift.mockImplementation(async () => {
      state = "cancelled";
      return { kind: "cancelada" };
    });
    const { d, send, completeFollowupTurn: completeFollowUpTurn } = deps();
    await createHandler(d)(job(), fakePool(), { workerId: "w1" });
    expect(send).not.toHaveBeenCalled();
    expect(completeFollowUpTurn).not.toHaveBeenCalled();
    expect(inserts).toHaveLength(0);
  });

  it("control: no one in command (or allow policy), sending follows", async () => {
    const { d, send, completeFollowupTurn: completeFollowUpTurn } = deps();
    await createHandler(d)(job(), fakePool(), { workerId: "w1" });
    expect(send).toHaveBeenCalledTimes(1);
    expect(completeFollowUpTurn).toHaveBeenCalledTimes(1);
  });

  it("classifying does not speak to the customer: it is not checked", async () => {
    const { d } = deps();
    await createHandler(d)(job("classify"), fakePool(), { workerId: "w1" }).catch(() => undefined);
    expect(applyPersonInCommandToShift).not.toHaveBeenCalled();
  });
});
