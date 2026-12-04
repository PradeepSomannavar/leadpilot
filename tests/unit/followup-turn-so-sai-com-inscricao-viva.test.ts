import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { JobRow } from "@/lib/agent-engine/queue/queue";

const runBeforeSend = vi.fn(async (args: Record<string, unknown>) => {
  await (args.send as (b: string) => Promise<unknown>)(args.body as string);
  return { status: "sent", outcome: { kind: "sent" }, trace: [] };
});
vi.mock("@/lib/agent-engine/guardrails/before-send", () => ({ runBeforeSend }));

vi.mock("@/lib/agent-engine/agent/human-handoff", () => ({
  isLeadInHandoff: vi.fn(async () => false),
}));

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

const ORG = "org-1";
const LEAD = "lead-1";
const CONVERSATION = "conversa-1";
const CHANNEL = "canal-1";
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

function job(): JobRow {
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
      purpose: "send_message",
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


interface Scenario {
  inscricao: { current_node_id: string; status: string } | null;
}

let inserts: Array<{ sql: string; params: unknown[] }> = [];

function fakePool(c: Scenario) {
  const query = vi.fn(async (sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }> => {
    if (/insert into followup_enrollment_events/.test(sql)) {
      inserts.push({ sql, params: params ?? [] });
      return { rows: [] };
    }
    if (sql.includes("d.fechada_em::text"))
      return { rows: [{ ...boundary, status: "open", demanda_fechada_em: null }] };
    if (/from conversations/.test(sql))
      return { rows: [{ id: CONVERSATION, channel_session_id: CHANNEL, archived_at: null }] };

    if (/from followup_enrollments/.test(sql) && !/left join ai_agents/.test(sql)) {
      return { rows: c.inscricao ? [{ ...c.inscricao }] : [] };
    }
    return { rows: [] };
  });
  return { query } as never;
}

function deps() {
  const send = vi.fn(async (input: Record<string, unknown>) => ({ ok: true }));
  const completeFollowUpTurn = vi.fn(async () => undefined);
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
  ({ createFollowupTurnHandler: createHandler } =
    await import("@/lib/agent-engine/agent/followup-turn"));
}, 60_000);

beforeEach(() => {
  runBeforeSend.mockClear();
  runAgentTurn.mockClear();
  inserts = [];
});

describe("the flow shift in front of the inscription that is no longer alive", () => {
  it("subscription deleted (flow deleted by route): sends nothing", async () => {
    const { d, send, completeFollowupTurn: completeFollowUpTurn } = deps();
    await createHandler(d)(job(), fakePool({ inscricao: null }), { workerId: "w1" });

    expect(
      runBeforeSend,
      "a cadeia de envio foi tocada para um fluxo que não existe mais",
    ).not.toHaveBeenCalled();
    expect(send, "a mensagem do fluxo apagado saiu para o lead").not.toHaveBeenCalled();
    expect(
      completeFollowUpTurn,
      "o turno completou contra uma inscrição que não existe",
    ).not.toHaveBeenCalled();
  });

  it("registration canceled by queue: sends nothing", async () => {
    const { d, send } = deps();
    await createHandler(d)(
      job(),
      fakePool({ inscricao: { current_node_id: IN, status: "cancelled" } }),
      { workerId: "w1" },
    );

    expect(runBeforeSend).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("subscription paused: sends nothing", async () => {
    const { d, send } = deps();
    await createHandler(d)(
      job(),
      fakePool({ inscricao: { current_node_id: IN, status: "paused_manual" } }),
      { workerId: "w1" },
    );

    expect(runBeforeSend).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("registration moved to another node: does not send anything", async () => {
    const { d, send } = deps();
    await createHandler(d)(
      job(),
      fakePool({ inscricao: { current_node_id: "outro-no", status: "active" } }),
      { workerId: "w1" },
    );

    expect(runBeforeSend).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("control: live registration on the SAME node sends and completes", async () => {
    const { d, send, completeFollowupTurn: completeFollowUpTurn } = deps();
    await createHandler(d)(
      job(),
      fakePool({ inscricao: { current_node_id: IN, status: "active" } }),
      { workerId: "w1" },
    );

    expect(runBeforeSend).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(completeFollowUpTurn).toHaveBeenCalledTimes(1);
  });
});

describe("#2262 — discard during PAUSE writes turn_discarded; the other outcomes remain silent", () => {
  const PARAMS_EXPECTED = [
    ORG,
    REGISTRATION,
    IN,
    { job_id: "job-1", motivo: "inscricao_pausada" },
    `${IN}:1:descartado`,
  ];

  it("⭐ paused_handoff: sends nothing and writes turn_discarded with the key …:discarded", async () => {
    const { d, send, completeFollowupTurn: completeFollowUpTurn } = deps();
    await createHandler(d)(
      job(),
      fakePool({ inscricao: { current_node_id: IN, status: "paused_handoff" } }),
      { workerId: "w1" },
    );

    expect(send).not.toHaveBeenCalled();
    expect(completeFollowUpTurn).not.toHaveBeenCalled();
    expect(inserts, "a pausa descartou o turno sem deixar rastro").toHaveLength(1);
    expect(inserts[0]!.sql).toMatch(/'turn_discarded'/);

    expect(inserts[0]!.sql).toContain("on conflict (enrollment_id, idempotency_key)");
    expect(inserts[0]!.params).toEqual(PARAMS_EXPECTED);


    expect(String(PARAMS_EXPECTED[4])).not.toMatch(/:[0-9]+$/);
  });

  it("paused_manual (human intervention, which also has resumption): records the same trace", async () => {
    const { d, send } = deps();
    await createHandler(d)(
      job(),
      fakePool({ inscricao: { current_node_id: IN, status: "paused_manual" } }),
      { workerId: "w1" },
    );

    expect(send).not.toHaveBeenCalled();
    expect(inserts).toHaveLength(1);
    expect(inserts[0]!.params).toEqual(PARAMS_EXPECTED);
  });

  it("paused, but the shift is not SHIPPING (classify): no trace — whoever decides what to classify is the grace period", async () => {
    const { d, send } = deps();
    const sort = { ...job(), payload: { ...job().payload, purpose: "classify" } };
    await createHandler(d)(
      sort,
      fakePool({ inscricao: { current_node_id: IN, status: "paused_handoff" } }),
      { workerId: "w1" },
    );

    expect(send).not.toHaveBeenCalled();
    expect(inserts).toHaveLength(0);
  });

  it("canceled: no trace — there is no resumption that requeues", async () => {
    const { d } = deps();
    await createHandler(d)(
      job(),
      fakePool({ inscricao: { current_node_id: IN, status: "cancelled" } }),
      { workerId: "w1" },
    );
    expect(inserts).toHaveLength(0);
  });

  it("paused but outside the node (the step walked before the pause): no trace", async () => {
    const { d } = deps();
    await createHandler(d)(
      job(),
      fakePool({ inscricao: { current_node_id: "outro-no", status: "paused_handoff" } }),
      { workerId: "w1" },
    );
    expect(inserts).toHaveLength(0);
  });

  it("inscription erased: no trace — no line to record", async () => {
    const { d } = deps();
    await createHandler(d)(job(), fakePool({ inscricao: null }), { workerId: "w1" });
    expect(inserts).toHaveLength(0);
  });

  it("control: VIVA registration on the same node does not record anything (the sending is the trail)", async () => {
    const { d, send } = deps();
    await createHandler(d)(
      job(),
      fakePool({ inscricao: { current_node_id: IN, status: "active" } }),
      { workerId: "w1" },
    );
    expect(send).toHaveBeenCalledTimes(1);
    expect(inserts).toHaveLength(0);
  });
});
