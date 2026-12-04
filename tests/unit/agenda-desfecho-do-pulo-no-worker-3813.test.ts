import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { JobRow } from "@/lib/agent-engine/queue/queue";
import type { createFollowupTurnHandler } from "@/lib/agent-engine/agent/followup-turn";
import type { AdminClient, TickDeps } from "@/lib/followup/engine";

const ORG = "org-1";
const CONTACT = "contact-1";
const CONVERSATION = "conversa-1";
const CHANNEL = "canal-1";
const REGISTRATION = "11111111-1111-4111-8111-111111111111";
const IN = "passo";
const COMMITMENT = "compromisso-1";

const round = vi.hoisted(() => ({
  runBeforeSend: vi.fn(async () => ({ status: "sent", outcome: { kind: "sent" } })),
  runAgentTurn: vi.fn(async () => undefined),
}));

vi.mock("@/lib/agent-engine/guardrails/before-send", () => ({ runBeforeSend: round.runBeforeSend }));
vi.mock("@/lib/agent-engine/agent/human-handoff", () => ({ isLeadInHandoff: vi.fn(async () => false) }));
vi.mock("@/lib/agent-engine/edge/crm/get-lead-context", () => ({
  getLeadContext: vi.fn(async () => ({
    ok: true,
    context: { contact: { is_blocked: false } },
    lgpd: { isAnonymized: false, isProspecting: false, legalBasis: {} },
  })),
}));
vi.mock("@/lib/agent-engine/agent/inbound-turn", () => ({
  runAgentTurn: round.runAgentTurn,
  JobSettledError: class JobSettledError extends Error {},
  ritualBlocks: vi.fn(),
}));
vi.mock("@/lib/agent-engine/edge/crm/send-ledger", () => ({
  resultadoDoEnvioDoFollowup: vi.fn(async () => ({ kind: "sent" })),
  applySendOutcome: vi.fn(async () => undefined),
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

const BOUNDARY = {
  organization_id: ORG,
  contact_id: CONTACT,
  conversation_id: CONVERSATION,
  service_revision: 1,
  demanda_id: null,
  demanda_revision: null,
};


const NOW = new Date("2026-10-20T13:00:00.000Z");
const COMMITMENT_ALIVE = {
  id: COMMITMENT,
  contact_id: CONTACT,
  revision: 1,
  starts_at: "2026-10-22T13:00:00.000Z",
  ends_at: "2026-10-22T14:00:00.000Z",
  status: "pending",
};

function fakePool(choice: string | null) {
  const sqls: string[] = [];
  const query = vi.fn(async (sql: string): Promise<{ rows: Array<Record<string, unknown>> }> => {
    sqls.push(sql);
    if (sql.includes("d.fechada_em::text")) return { rows: [{ ...BOUNDARY, status: "open", demanda_fechada_em: null }] };

    if (/from followup_enrollments/.test(sql) && /left join ai_agents/.test(sql)) {
      return { rows: [{ followup: choice === null ? {} : { quando_ha_compromisso: choice } }] };
    }
    if (/from followup_enrollments/.test(sql)) {
      return { rows: [{ current_node_id: IN, status: "active" }] };
    }
    if (/from calendar_appointments/.test(sql)) return { rows: [COMMITMENT_ALIVE] };
    if (/select settings from organizations/.test(sql)) return { rows: [{ settings: { agenda: null } }] };
    if (/left join channel_knobs/.test(sql)) return { rows: [KNOBS] };
    if (/from conversations/.test(sql)) return { rows: [{ id: CONVERSATION, channel_session_id: CHANNEL, archived_at: null }] };
    return { rows: [] };
  });
  return { pool: { query } as never, sqls };
}

function job(extra: Record<string, unknown> = {}): JobRow {
  return {
    id: "job-1",
    organization_id: ORG,
    contact_id: CONTACT,
    kind: "followup_turn",
    source_event_id: null,
    payload: {
      followup_enrollment_id: REGISTRATION,
      node_id: IN,
      purpose: "send_message",
      service_boundary: BOUNDARY,
      ...extra,
    },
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

function deps() {
  const send = vi.fn(async (input: Record<string, unknown>) => ({ kind: "sent" as const, idempotencyKey: "k" }));
  const completeFollowupTurn = vi.fn(async (poolLocal: unknown, input: Record<string, unknown>) => undefined);
  const d = {
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    crmCfg: {},
    llmCfg: {},
    knobs: {},
    clock: () => NOW,
    channel: () => ({ send }),
    completeFollowupTurn,
  } as never;
  return { d, send, completeFollowupTurn };
}

describe("the agenda skip in the follow-up worker (#3813)", () => {
  let createHandler: typeof createFollowupTurnHandler;

  beforeAll(async () => {
    ({ createFollowupTurnHandler: createHandler } = await import(
      "@/lib/agent-engine/agent/followup-turn"
    ));
  }, 60_000);

  beforeEach(() => {
    round.runAgentTurn.mockClear();
    round.runBeforeSend.mockClear();
  });

  it("flow in `nao_enviar` + live commitment: AI step skips with reason, without spending model", async () => {
    const { d, send, completeFollowupTurn } = deps();
    const { pool } = fakePool("nao_enviar");

    await createHandler(d)(job({ prompt_hint: "Retome a conversa." }), pool, { workerId: "w1" });

    expect(round.runAgentTurn, "a IA foi chamada para um passo que o fluxo mandou pular").not.toHaveBeenCalled();
    expect(send, "a mensagem saiu para um contato com horário marcado").not.toHaveBeenCalled();
    expect(completeFollowupTurn).toHaveBeenCalledTimes(1);
    expect(completeFollowupTurn.mock.calls[0]![1]).toMatchObject({
      nodeId: IN,
      result: { kind: "skipped", reason: "compromisso_na_agenda" },
    });
  });

  it("flow in `nao_enviar` + live appointment: fixed text jumps with reason, without touching the send string", async () => {
    const { d, send, completeFollowupTurn } = deps();
    const { pool } = fakePool("nao_enviar");

    await createHandler(d)(job({ fixed_body: "Oi! Passando para retomar." }), pool, { workerId: "w1" });

    expect(round.runBeforeSend, "a cadeia de guardrails rodou para um envio que não sai").not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(completeFollowupTurn.mock.calls[0]![1]).toMatchObject({
      result: { kind: "skipped", reason: "compromisso_na_agenda" },
    });
  });

  it("flow in `enviar`: the agenda does not hold the pace", async () => {
    const { d, completeFollowupTurn } = deps();
    const { pool } = fakePool("enviar");

    await createHandler(d)(job({ prompt_hint: "Retome a conversa." }), pool, { workerId: "w1" });

    expect(round.runAgentTurn, "`enviar` foi tratado como pulo").toHaveBeenCalledTimes(1);
    expect(completeFollowupTurn.mock.calls[0]![1]).toMatchObject({ result: { kind: "sent" } });
  });

  it("without the key (default `adiar`): today's behavior, and no further calendar consultation", async () => {
    const { d } = deps();
    const { pool, sqls } = fakePool(null);

    await createHandler(d)(job({ prompt_hint: "Retome a conversa." }), pool, { workerId: "w1" });

    expect(round.runAgentTurn).toHaveBeenCalledTimes(1);
    expect(
      sqls.some((s) => /from calendar_appointments/.test(s)),
      "o caminho padrão passou a pagar uma leitura de agenda que não muda nada",
    ).toBe(false);
  });
});



const IN_WAIT = {
  id: IN,
  type: "wait",
  label: "48 h",
  position: { x: 0, y: 0 },
  config: { mode: "fixed", duration_ms: 172_800_000 },
} as never;

const IN_END = {
  id: "fim",
  type: "end",
  label: "End",
  position: { x: 0, y: 0 },
  config: { outcome: "exhausted" },
} as never;

function registration() {
  return {
    id: REGISTRATION,
    organization_id: ORG,
    pointer_id: "ptr-1",
    version_id: "ver-1",
    contact_id: CONTACT,
    conversation_id: CONVERSATION,
    current_node_id: IN,
    status: "active",
    next_eval_at: NOW.toISOString(),
    claimed_until: null,
    attempts: 0,
    max_attempts: 5,
    last_error: null,
    steps_taken: 1,
    outcome: null,
    cancel_reason: null,
    started_at: NOW.toISOString(),
    completed_at: null,
    updated_at: NOW.toISOString(),
  };
}

function databaseOfTick(errorOfStores: unknown) {
  const patches: Array<Record<string, unknown>> = [];
  const events: Array<Record<string, unknown>> = [];
  let loadedGraph = false;
  const db: Record<string, unknown> = {
    loadFlowGraph: async () => {
      loadedGraph = true;
      return { nodes: [IN_WAIT, IN_END], edges: [] };
    },
    loadLeadFacts: async () => ({ lead_stage: null, tags: [], contact_name: null, custom_fields: {} }),
    loadEnrollmentEvents: async () => events,
    loadLastInboundBody: async () => null,
    loadFlowPointerName: async () => null,
    loadRenderContext: async () => null,
    insertEnrollmentEvent: async (e: Record<string, unknown>) => {
      events.push(e);
      return { inserted: true };
    },
    updateEnrollment: async (i: string, _o: string, p: Record<string, unknown>) => void patches.push(p),
    applyEnrollmentStep: async (i: string, _o: string, p: Record<string, unknown>) => void patches.push(p),
    assertServiceBoundary: async () => {},
    assertAgenda: async () => {
      if (errorOfStores) throw errorOfStores;
    },
    retornoQueSeguraOFluxo: async () => null,
  };
  const deps = { db: db as unknown as AdminClient, clock: () => NOW, enqueueJob: vi.fn(async () => {}) } as TickDeps;
  return { deps, patches, grafoCarregado: () => loadedGraph };
}

describe("the tick in front of the jump through the agenda (#3813)", () => {
  it("`nao_enviar` (ScheduleSkippedError): follow the step — don’t cancel, don’t reschedule", async () => {
    const { CalendarSkipError: CalendarSkippedError } = await import("@/lib/agenda/escolha-no-envio");
    const error = new CalendarSkippedError({
      adiar: true,
      motivo: "agendado",
      appointment_id: COMMITMENT,
      reavaliar_em: null,
    });
    const { deps, patches, grafoCarregado: graphLoaded } = databaseOfTick(error);
    const { avancarEnrollmentAtivo: advanceEnrollmentActive } = await import("@/lib/followup/engine");

    await advanceEnrollmentActive(deps, registration() as never);

    expect(graphLoaded(), "o motor parou no pulo em vez de seguir o passo").toBe(true);
    expect(
      patches.some((p) => p.status === "cancelled"),
      "o pulo pela agenda cancelou o acompanhamento",
    ).toBe(false);
    expect(
      patches.some((p) => "next_eval_at" in p && p.last_error !== undefined),
      "o pulo pela agenda reagendou como se fosse adiamento",
    ).toBe(false);
  });

  it("`adiar` (AgendaDeferredError): continues rescheduling as always", async () => {
    const { CalendarDeferredError: CalendarDeferredError } = await import("@/lib/agenda/protecao-followup");
    const error = new CalendarDeferredError({
      adiar: true,
      motivo: "agendado",
      appointment_id: COMMITMENT,
      reavaliar_em: "2026-10-22T13:00:00.000Z",
    });
    const { deps, patches, grafoCarregado: graphLoaded } = databaseOfTick(error);
    const { avancarEnrollmentAtivo: advanceEnrollmentActive } = await import("@/lib/followup/engine");

    await advanceEnrollmentActive(deps, registration() as never);

    expect(graphLoaded()).toBe(false);
    expect(patches).toEqual([
      { next_eval_at: "2026-10-22T13:00:00.000Z", claimed_until: null, last_error: "agenda:agendado" },
    ]);
  });
});
