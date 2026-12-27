import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type * as GetLeadContext from "@/lib/agent-engine/edge/crm/get-lead-context";
import type { JobRow } from "@/lib/agent-engine/queue/queue";

const getLeadContext = vi.fn();
const runModelCall = vi.fn();


vi.mock("@/lib/agent-engine/edge/crm/get-lead-context", async (original) => ({
  ...(await original<typeof GetLeadContext>()),
  getLeadContext,
}));
vi.mock("@/lib/agent-engine/edge/llm/run-model-call", () => ({ runModelCall }));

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


let sendClosedIn: Date | null = null;

const pool = {
  query: vi.fn(async (sql: string) => {
    if (sql.includes("d.fechada_em::text")) return { rows: [{ ...boundary, status: "open", demanda_fechada_em: null }] };
    if (sql.includes("'action_sent'")) return { rows: [{ fechado_em: sendClosedIn }] };
    if (/from conversations c/.test(sql)) return { rows: [{ channel_session_id: "canal-1", archived_at: null }] };

    if (sql.includes("select current_node_id, status from followup_enrollments")) {
      return { rows: [{ current_node_id: "c1", status: "active" }] };
    }
    return { rows: [] };
  }),
} as never;

function context(messages: { direction: "inbound" | "outbound"; body: string; sent_at: string }[]) {
  return { ok: true, context: { contact: { is_blocked: false }, messages } };
}

const SEND = { direction: "outbound" as const, body: "Posso te mandar o link?", sent_at: "2026-09-26T10:00:00-03:00" };

const complete = vi.fn(async () => undefined);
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
  sendClosedIn = null;
  complete.mockClear();
  runModelCall.mockReset();
  getLeadContext.mockReset();
});

describe("followup_turn purpose=classify", () => {
  it("no inbound after the last send: ends without calling the model and WITHOUT completing the step — just the trail of waiting", async () => {
    getLeadContext.mockResolvedValue(
      context([{ direction: "inbound", body: "oi", sent_at: "2026-09-26T09:00:00-03:00" }, SEND]),
    );

    await run(job, pool, { workerId: "w1" });


    expect(getLeadContext).toHaveBeenCalledTimes(1);
    expect(runModelCall).not.toHaveBeenCalled();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledWith(pool, expect.objectContaining({ nodeId: "c1", result: { kind: "awaiting_reply" } }));
  });

  it("control: with inbound after sending, classifies by model and concludes with the class", async () => {
    getLeadContext.mockResolvedValue(
      context([SEND, { direction: "inbound", body: "quero sim", sent_at: "2026-09-26T10:05:00-03:00" }]),
    );
    runModelCall.mockResolvedValue({ result: { text: '{"class": "quer"}' }, model: "m" });

    await run(job, pool, { workerId: "w1" });

    expect(runModelCall).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledWith(
      pool,
      expect.objectContaining({ nodeId: "c1", result: { kind: "classified", class: "quer" } }),
    );
  });

  const WITH_AGENT_IN_MEDIUM = [
    { direction: "inbound" as const, body: "oi", sent_at: "2026-09-26T09:00:00-03:00" },
    SEND,
    { direction: "inbound" as const, body: "quero sim", sent_at: "2026-09-26T10:05:00-03:00" },
    { direction: "outbound" as const, body: "Que ótimo! Já te mando.", sent_at: "2026-09-26T10:05:30-03:00" },
  ];

  it("the agent responded before the job: classifies the lead's response to FLOW SEND", async () => {
    sendClosedIn = new Date("2026-09-26T10:00:00.400-03:00");
    getLeadContext.mockResolvedValue(context(WITH_AGENT_IN_MEDIUM));
    runModelCall.mockResolvedValue({ result: { text: '{"class": "quer"}' }, model: "m" });

    await run(job, pool, { workerId: "w1" });

    expect(runModelCall).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(runModelCall.mock.calls[0])).toContain("quero sim");
    expect(complete).toHaveBeenCalledWith(pool, expect.objectContaining({ result: { kind: "classified", class: "quer" } }));
  });

  it("the response that arrives at the SAME second that the send step closed is still a response", async () => {

    sendClosedIn = new Date("2026-09-26T10:00:00.900-03:00");
    getLeadContext.mockResolvedValue(
      context([SEND, { direction: "inbound", body: "sim", sent_at: "2026-09-26T10:00:00-03:00" }]),
    );
    runModelCall.mockResolvedValue({ result: { text: '{"class": "quer"}' }, model: "m" });

    await run(job, pool, { workerId: "w1" });

    expect(complete).toHaveBeenCalledWith(pool, expect.objectContaining({ result: { kind: "classified", class: "quer" } }));
  });

  it("inbound without text after sending does not become an empty question in the model", async () => {
    sendClosedIn = new Date("2026-09-26T10:00:00.400-03:00");
    getLeadContext.mockResolvedValue(
      context([SEND, { direction: "inbound", body: "  ", sent_at: "2026-09-26T10:05:00-03:00" }]),
    );

    await run(job, pool, { workerId: "w1" });

    expect(runModelCall).not.toHaveBeenCalled();
    expect(complete).toHaveBeenCalledWith(pool, expect.objectContaining({ result: { kind: "awaiting_reply" } }));
  });

  it("without sending the flow before the node, the rule from before applies (the inbound one that no one responded to)", async () => {
    getLeadContext.mockResolvedValue(context(WITH_AGENT_IN_MEDIUM));

    await run(job, pool, { workerId: "w1" });

    expect(runModelCall).not.toHaveBeenCalled();
    expect(complete).toHaveBeenCalledWith(pool, expect.objectContaining({ result: { kind: "awaiting_reply" } }));
  });
});
