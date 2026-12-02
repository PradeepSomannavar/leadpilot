import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import {
  createSupabaseAdminClient,
  runFollowupTick,
  type AdminClient,
  type FollowupJobRequest,
} from "@/lib/followup/engine";
import type { FlowGraph } from "@/lib/followup/graph-schema";
import type { EnrollmentRow } from "@/lib/followup/node-handlers";
import { folgaDepoisDoRetorno, reavaliarDepoisDoRetorno } from "@/lib/followup/retorno-segura-o-fluxo";
import { createSupabaseSilenceSweepDb, runSilenceSweep, type SilenceSweepDb } from "@/lib/followup/silence-sweep";

const NOW = new Date("2026-09-25T15:00:00.000Z");
const RETURN = "2026-09-30T12:00:00.000Z";

function adminOfCronJobs(responses: Array<Array<Record<string, unknown>>>) {
  let queries = 0;
  const chain: Record<string, unknown> = new Proxy(
    {},
    {
      get(target, prop) {
        if (prop === "then") {
          const rows = responses[queries++] ?? [];
          return (resolve: (value: unknown) => unknown) => resolve({ data: rows, error: null });
        }
        return () => chain;
      },
    },
  );
  return { admin: { from: () => chain } as unknown as SupabaseClient };
}

describe("silence sweep", () => {
  function sweepDb(withReturn: Set<string>) {
    const insert = vi.fn(async () => ({ inserted: true }));
    const db: SilenceSweepDb = {
      loadActiveSilencePointers: async () => [
        { id: "ptr", organization_id: "org", active_version_id: "v1", threshold_minutes: 60, segments: [] },
      ],
      loadSilentContactIds: async () => ["contato-com-retorno", "outro"],
      loadContatosComRetornoVivo: async () => withReturn,
      loadEncerramentosDoFluxo: async () => new Map(),
      loadContatosComPessoaNoComando: async () => new Set<string>(),
      loadContatosComInscricaoViva: async () => new Set<string>(),
      loadContactIdsEmCooldown: async () => new Set<string>(),
      loadTriggerNode: async () => ({ id: "inicio", pedeAgente: false }),
      insertEnrollment: insert,
    };
    return { db, insert };
  }
  const gateDb = { loadEnabledPublishedFollowupAgents: async () => [] };

  it("⭐ those who have a scheduled return are left out; the rest of the silent ones enter", async () => {
    const { db, insert } = sweepDb(new Set(["contato-com-retorno"]));
    const summary = await runSilenceSweep({ db, gateDb, clock: () => NOW });

    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ contact_id: "outro" }));
    expect(summary.skipped_pending_return).toBe(1);
    expect(summary.enrolled).toBe(1);
  });

  it("⭐ each flow asks with its own slack: 40 min → 4 h, 3 days → 3 days", async () => {
    for (const [trigger, slack] of [
      [40, 4 * 3_600_000],
      [3 * 24 * 60, 72 * 3_600_000],
    ] as const) {
      const { db } = sweepDb(new Set());
      const question = vi.fn(async (org: string, slack_Ms: number) => new Set<string>());
      db.loadActiveSilencePointers = async () => [
        { id: "ptr", organization_id: "org", active_version_id: "v1", threshold_minutes: trigger, segments: [] },
      ];
      db.loadContatosComRetornoVivo = question;
      await runSilenceSweep({ db, gateDb, clock: () => NOW });
      expect(question).toHaveBeenCalledWith("org", slack);
    }
  });

  it("control: no return, both enter", async () => {
    const { db, insert } = sweepDb(new Set());
    await runSilenceSweep({ db, gateDb, clock: () => NOW });
    expect(insert).toHaveBeenCalledTimes(2);
  });

  it("⭐ #2907: return ALREADY EXECUTED 2 hours ago also safe — the scan does not overwrite", async () => {
    const { admin } = adminOfCronJobs([
      [],
      [{ contact_id: "contato-com-retorno", next_run_at: new Date(Date.now() - 2 * 3_600_000).toISOString() }],
    ]);
    const withReturn = await createSupabaseSilenceSweepDb(admin).loadContatosComRetornoVivo("org", folgaDepoisDoRetorno(60));
    expect(withReturn.has("contato-com-retorno")).toBe(true);

    const { db, insert } = sweepDb(withReturn);
    const summary = await runSilenceSweep({ db, gateDb, clock: () => NOW });

    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ contact_id: "outro" }));
    expect(summary.skipped_pending_return).toBe(1);
    expect(summary.enrolled).toBe(1);
  });
});

describe("registration that was already underway", () => {
  const GRAPH: FlowGraph = {
    nodes: [
      { id: "oferta", type: "action", label: "Oferta", position: { x: 0, y: 0 }, config: { mode: "text", body: "oi" } },
      { id: "fim", type: "end", label: "End", position: { x: 0, y: 0 }, config: { outcome: "exhausted" } },
    ],
    edges: [{ id: "oferta-fim", source: "oferta", target: "fim", priority: 0, condition: { type: "always" } }],
  };

  function store(safeUntil: string | null) {
    const enrollment: EnrollmentRow = {
      id: "enr-1",
      organization_id: "org",
      pointer_id: "ptr",
      version_id: "v1",
      contact_id: "contato-com-retorno",
      conversation_id: null,
      current_node_id: "oferta",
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
    const events: Array<{ event_type: string; payload: Record<string, unknown> }> = [];
    const jobs: FollowupJobRequest[] = [];
    const db: AdminClient = {
      retornoQueSeguraOFluxo: async () => safeUntil,
      async claimDueEnrollments() {
        return enrollment.next_eval_at !== null && Date.parse(enrollment.next_eval_at) <= NOW.getTime()
          ? [{ ...enrollment }]
          : [];
      },
      loadFlowGraph: async () => GRAPH,
      loadLeadFacts: async () => ({ lead_stage: null, tags: [] }),
      loadEnrollmentEvents: async () => [],
      loadLastInboundBody: async () => null,
      async insertEnrollmentEvent(e) {
        events.push({ event_type: e.event_type, payload: e.payload });
        return { inserted: true };
      },
      async updateEnrollment(id, org, patch) {
        Object.assign(enrollment, patch);
      },
      loadFlowPointerName: async () => "Remarketing",
      insertDeadInboxItem: async () => undefined,
      persistirRespostaFollowup: async () => undefined,
    };
    const tick = () => runFollowupTick({ db, clock: () => NOW, enqueueJob: async (j) => void jobs.push(j) });
    return { enrollment, eventos: events, jobs, tick };
  }

  it("⭐ is insured until the date of the rule: nothing goes into the queue and the dossier says why", async () => {
    const until = reavaliarDepoisDoRetorno(RETURN, 60);
    const l = store(until);
    await l.tick();

    expect(l.jobs).toHaveLength(0);
    expect(l.enrollment.next_eval_at).toBe(until);
    expect(l.enrollment.current_node_id).toBe("oferta");
    expect(l.eventos.map((e) => e.event_type)).toEqual(["held_by_return"]);
  });

  it("control: no return, the same step queues the sending", async () => {
    const l = store(null);
    await l.tick();
    expect(l.jobs).toHaveLength(1);
    expect(l.eventos.map((e) => e.event_type)).not.toContain("held_by_return");
  });

  it("the rule returns the flow trigger after return, never less than 4 h", () => {
    const HOUR = 3_600_000;
    const wait = (triggerMinutes: number) =>
      Date.parse(reavaliarDepoisDoRetorno(RETURN, triggerMinutes)) - Date.parse(RETURN);
    expect(wait(40)).toBe(4 * HOUR);
    expect(wait(60)).toBe(4 * HOUR);
    expect(wait(3 * 24 * 60)).toBe(72 * HOUR);
  });

  it("⭐ production adapter reads subscription flow trigger: 3 day flow holds 3 days", async () => {

    const responses: unknown[] = [
      [{ next_run_at: RETURN }],
      { trigger_config: { kind: "silence", params: { threshold_minutes: 3 * 24 * 60 } } },
    ];
    let i = 0;
    const from = () => {
      const data = responses[i++];
      const chain: Record<string, unknown> = new Proxy(
        {},
        {
          get(t, prop) {
            if (prop === "then") return (resolve: (v: unknown) => unknown) => resolve({ data, error: null });
            return () => chain;
          },
        },
      );
      return chain;
    };
    const db = createSupabaseAdminClient({ from } as unknown as SupabaseClient);
    const { enrollment } = store(null);
    expect(await db.retornoQueSeguraOFluxo!(enrollment)).toBe("2026-10-03T12:00:00.000Z");
  });
});
