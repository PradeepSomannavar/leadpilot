import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type * as GetLeadContext from "@/lib/agent-engine/edge/crm/get-lead-context";
import type { JobRow } from "@/lib/agent-engine/queue/queue";

const getLeadContext = vi.fn();
const runModelCall = vi.fn();
const observe = vi.fn();

vi.mock("@/lib/agent-engine/edge/crm/get-lead-context", async (original) => ({
  ...(await original<typeof GetLeadContext>()),
  getLeadContext,
}));
vi.mock("@/lib/agent-engine/edge/llm/run-model-call", () => ({ runModelCall }));

vi.mock("@/lib/ai/decisao/followup", () => ({
  consultarJevNoFollowup: () => ({ escolha: Promise.resolve(null), observar: observe }),
}));

const ORG = "org-1";
const LEAD = "lead-1";
const CONVERSATION = "conversa-1";
const boundary = { organization_id: ORG, contact_id: LEAD, conversation_id: CONVERSATION, service_revision: 1, demanda_id: null, demanda_revision: null };

const job = {
  id: "job-1",
  organization_id: ORG,
  contact_id: LEAD,
  kind: "followup_turn",
  source_event_id: null,
  payload: {
    service_boundary: boundary,
    followup_enrollment_id: "7d4f1c2a-0b1e-4c5d-9e8f-1a2b3c4d5e6f",
    node_id: "c1",
    purpose: "classify",
    classes: ["quer", "não quer"],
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

const pool = {
  query: vi.fn(async (sql: string) => {
    if (sql.includes("d.fechada_em::text")) return { rows: [{ ...boundary, status: "open", demanda_fechada_em: null }] };
    if (sql.includes("'action_sent'")) return { rows: [{ fechado_em: null }] };
    if (/from conversations c/.test(sql)) return { rows: [{ channel_session_id: "canal-1", archived_at: null }] };

    if (sql.includes("select current_node_id, status from followup_enrollments")) {
      return { rows: [{ current_node_id: "c1", status: "active" }] };
    }
    return { rows: [] };
  }),
} as never;

const order: string[] = [];
let conclusionFalls = false;
const complete = vi.fn(async (poolLocal: unknown, p: { result: unknown }) => {
  order.push(`concluir ${JSON.stringify(p.result)}`);
  if (conclusionFalls) throw new Error("conexão caiu ao concluir o passo");
});
let run: (job: JobRow, pool: never, ctx: { workerId: string }) => Promise<void>;

beforeAll(async () => {
  const { createFollowupTurnHandler: createFollowUpTurnHandler } = await import("@/lib/agent-engine/agent/followup-turn");
  run = createFollowUpTurnHandler({
    knobs: { historyLimit: 20, maxContextTokens: 4000 },
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    completeFollowupTurn: complete,
  } as never);
}, 60_000);

beforeEach(() => {
  order.length = 0;
  conclusionFalls = false;
  complete.mockClear();
  observe.mockReset();
  observe.mockImplementation((classValue: string | null) => order.push(`observar ${String(classValue)}`));
  runModelCall.mockReset();

  getLeadContext.mockResolvedValue({
    ok: true,
    context: {
      contact: { is_blocked: false },
      conversation_id: CONVERSATION,
      messages: [{ direction: "inbound", body: "quero sim", sent_at: "2026-09-26T10:05:00-03:00" }],
    },
  });
});

describe("Jev's pair in the follow-up leads to the exit that completed the step", () => {
  it("the conclusion falls: the pair is left WITHOUT the outcome of this attempt — the retry, who can choose another, is the one who completes it", async () => {
    conclusionFalls = true;
    runModelCall.mockResolvedValue({ result: { text: '{"class": "quer"}' }, model: "m" });

    await expect(run(job, pool, { workerId: "w1" })).rejects.toThrow(/conexão caiu/);


    expect(complete).toHaveBeenCalledTimes(1);
    expect(observe.mock.calls).toEqual([[null]]);
  });

  it("completion passes: peer takes output AFTER it moves the stream", async () => {
    runModelCall.mockResolvedValue({ result: { text: '{"class": "não quer"}' }, model: "m" });

    await run(job, pool, { workerId: "w1" });

    expect(order).toEqual(['concluir {"kind":"classified","class":"não quer"}', "observar não quer"]);
  });

  it("the usual AI does not classify: nothing is completed, and the pair is left without it (control)", async () => {
    runModelCall.mockResolvedValue({ result: { text: "não sei" }, model: "m" });

    await expect(run(job, pool, { workerId: "w1" })).rejects.toThrow(/no recognizable class/i);

    expect(complete).not.toHaveBeenCalled();
    expect(observe.mock.calls).toEqual([[null]]);
  });
});
