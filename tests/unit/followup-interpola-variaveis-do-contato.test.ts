import { beforeAll, describe, expect, it, vi } from "vitest";

import type { JobRow } from "@/lib/agent-engine/queue/queue";
import type { FlowGraph } from "@/lib/followup/graph-schema";
import { avancarEnrollmentAtivo, type AdminClient, type TickDeps } from "@/lib/followup/engine";
import type { EnrollmentEventRef, EnrollmentRow } from "@/lib/followup/node-handlers";

const NOW = new Date("2026-10-08T17:03:00.000Z");
const ORG = "org-1";
const CONTACT = "contact-1";
const CONVERSATION = "conversa-1";
const CHANNEL = "canal-1";
const TEMPLATE_ID = "22222222-2222-4222-8222-222222222222";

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
const runAgentTurn = vi.fn(async () => undefined);
vi.mock("@/lib/agent-engine/agent/inbound-turn", async (original) => ({
  ...(await original<typeof import("@/lib/agent-engine/agent/inbound-turn")>()),
  runAgentTurn,
}));
vi.mock("@/lib/agent-engine/edge/crm/send-ledger", () => ({
  resultadoDoEnvioDoFollowup: vi.fn(async () => ({ kind: "sent" })),
}));


describe("sticky follow-up text (#2528)", () => {
  const BODY = "Oi {{primeiro_nome}}, esta é a volta {{volta}} de {{voltas}}";

  function graph(body: string): FlowGraph {
    return {
      nodes: [{ id: "action-1", type: "action", config: { mode: "text", body } }],
      edges: [],
    } as unknown as FlowGraph;
  }

  function enrollment(): EnrollmentRow {
    return {
      id: "enr-1",
      organization_id: ORG,
      pointer_id: "ptr-1",
      version_id: "ver-1",
      contact_id: CONTACT,
      conversation_id: null,
      current_node_id: "action-1",
      status: "active",
      next_eval_at: NOW.toISOString(),
      claimed_until: null,
      attempts: 0,
      max_attempts: 5,
      last_error: null,
      steps_taken: 3,
      outcome: null,
      cancel_reason: null,
      started_at: NOW.toISOString(),
      completed_at: null,
      updated_at: NOW.toISOString(),
    };
  }


  const EVENTS: EnrollmentEventRef[] = [
    {
      node_id: "repeat-1",
      idempotency_key: "repeat-1:2",
      event_type: "node_advanced",
      payload: { repeat_index: 2, repeat_total: 3 },
    },
  ];

  async function enqueue(body: string, context: Record<string, unknown> | null): Promise<Record<string, unknown>> {
    const payloads: Array<Record<string, unknown>> = [];
    const db = {
      loadFlowGraph: vi.fn(async () => graph(body)),
      loadLeadFacts: vi.fn(async () => ({ lead_stage: null, tags: [] })),
      loadRenderContext: vi.fn(async () => context),
      loadEnrollmentEvents: vi.fn(async () => EVENTS),
      loadLastInboundBody: vi.fn(async () => null),
      loadFlowPointerName: vi.fn(async () => null),
      insertEnrollmentEvent: vi.fn(async () => ({ inserted: true })),
      updateEnrollment: vi.fn(async () => {}),
    } as unknown as AdminClient;
    const deps: TickDeps = {
      db,
      clock: () => NOW,
      enqueueJob: async (job) => {
        payloads.push(job.payload as unknown as Record<string, unknown>);
      },
    };
    await avancarEnrollmentAtivo(deps, enrollment());
    expect(payloads).toHaveLength(1);
    return payloads[0]!;
  }

  it("⭐ leaves with the FIRST NAME and return filled in — never the raw marking", async () => {
    const payload = await enqueue(BODY, {
      contact: { name: "Ana Souza" },
      lead: { custom_fields: { servico: "reforma" } },
    });

    expect(payload.fixed_body).toBe("Oi Ana, esta é a volta 2 de 3");
  });

  it("⭐ variable without value leaves the sentence with neighboring punctuation: \"Hi!\"", async () => {
    const payload = await enqueue("Oi {{primeiro_nome}}!", { contact: { name: null }, lead: null });

    expect(payload.fixed_body).toBe("Oi!");
  });

  it("the registration value is entered as TEXT — single pass, never becomes a model", async () => {
    const payload = await enqueue("Oi {{nome}}", {
      contact: { name: "{{lead.title}}" },
      lead: { title: "Obra" },
    });

    expect(payload.fixed_body).toBe("Oi {{lead.title}}");
  });

  it("without context in the adapter the behavior is as before — marking literals, never empty", async () => {
    const payload = await enqueue(BODY, null);

    expect(payload.fixed_body).toBe("Oi {{primeiro_nome}}, esta é a volta 2 de 3");
  });
});


describe("follow-up template (#2528)", () => {
  const BodyLocal = "Fechou a {{lead.custom_fields.servico}}, {{contact.name}}?";

  function fakePool() {
    const query = vi.fn(async (sql: string): Promise<{ rows: Array<Record<string, unknown>> }> => {


      if (sql.includes("d.fechada_em::text")) {
        return {
          rows: [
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
          ],
        };
      }
      if (sql.includes("select current_node_id, status from followup_enrollments")) {
        return { rows: [{ current_node_id: "passo", status: "active" }] };
      }
      if (/from message_templates/.test(sql)) return { rows: [{ body: BodyLocal }] };
      if (/from crm_leads/.test(sql)) {
        return { rows: [{ id: "lead-1", title: "Obra", custom_fields: { servico: "reforma" } }] };
      }
      if (/from contacts/.test(sql)) return { rows: [{ id: CONTACT, name: "Ana Souza", email: null }] };
      if (/from conversations/.test(sql)) {
        return { rows: [{ id: CONVERSATION, channel_session_id: CHANNEL, archived_at: null }] };
      }
      return { rows: [] };
    });
    return { query } as never;
  }

  function job(payload: Record<string, unknown>): JobRow {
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
        ...payload,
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
    return { d, send };
  }

  let createHandler: typeof import("@/lib/agent-engine/agent/followup-turn").createFollowupTurnHandler;

  beforeAll(async () => {
    ({ createFollowupTurnHandler: createHandler } = await import("@/lib/agent-engine/agent/followup-turn"));
  }, 60_000);

  it("⭐ the model body comes out with the BUSINESS and CONTACT resolved", async () => {
    const { d } = deps();
    runBeforeSend.mockClear();
    await createHandler(d)(job({ template_id: TEMPLATE_ID }), fakePool(), { workerId: "w1" });

    expect(runBeforeSend).toHaveBeenCalledTimes(1);
    expect(runBeforeSend.mock.calls[0]![0].body).toBe("Fechou a reforma, Ana Souza?");
  });

  it("⭐ the fixed text does NOT go through rendering again in turn — it is already rendered from the queue", async () => {


    const { d } = deps();
    runBeforeSend.mockClear();
    await createHandler(d)(job({ fixed_body: "Oi {{lead.custom_fields.servico}}, tudo?" }), fakePool(), {
      workerId: "w1",
    });

    expect(runBeforeSend.mock.calls[0]![0].body).toBe("Oi {{lead.custom_fields.servico}}, tudo?");
  });
});
