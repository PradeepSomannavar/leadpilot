import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import {
  INTERVALO_DA_VAGA_OCUPADA_MS,
  LIMITE_DA_VAGA_OCUPADA_MS,
  MOTIVO_DA_VAGA_OCUPADA_DEMAIS,
  VagaDoContatoOcupadaError,
  erroDoPatch,
  runFollowupTick,
  type AdminClient,
} from "@/lib/followup/engine";
import { descreveEvento } from "@/lib/followup/eventos-legiveis";
import type { FlowGraph } from "@/lib/followup/graph-schema";
import type { EnrollmentRow } from "@/lib/followup/node-handlers";

const NOW = new Date("2026-10-20T16:37:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

const STATUS_THAT_OCCUPY_SLOT = new Set(["active", "waiting_reply", "paused_handoff"]);
const REFUSAL_DO_INDEX = {
  code: "23505",
  message: 'duplicate key value violates unique constraint "idx_followup_enrollments_one_live"',
};

const GRAPH: FlowGraph = {
  nodes: [
    {
      id: "espera",
      type: "wait",
      label: "Aguardar 1 dia",
      position: { x: 0, y: 0 },
      config: { mode: "fixed", duration_ms: 86_400_000, immune_to_reply: true },
    },
    { id: "fim", type: "end", label: "End", position: { x: 0, y: 0 }, config: { outcome: "exhausted" } },
  ],
  edges: [{ id: "espera-fim", source: "espera", target: "fim", priority: 0, condition: { type: "always" } }],
};

interface EventOfTrail {
  enrollment_id: string;
  node_id: string | null;
  idempotency_key: string | null;
  event_type: string;
  payload: Record<string, unknown>;
}

function registrationOf(id: string, status: EnrollmentRow["status"], maxAttempts: number): EnrollmentRow {
  return {
    id,
    organization_id: "org",
    pointer_id: "ptr",
    version_id: "v1",
    contact_id: "contato-1",
    conversation_id: null,
    current_node_id: "espera",
    status,
    next_eval_at: NOW.toISOString(),
    claimed_until: null,
    attempts: 0,
    max_attempts: maxAttempts,
    last_error: null,
    steps_taken: 3,
    outcome: null,
    cancel_reason: null,
    started_at: NOW.toISOString(),
    completed_at: null,
    updated_at: NOW.toISOString(),
  };
}

function store(opts: {

  status?: EnrollmentRow["status"];
  maxAttempts?: number;

  quantas?: number;

  vaga?: string | null;
} = {}) {
  let now = NOW;
  let slot = opts.vaga === undefined ? "outro" : opts.vaga;
  const status = opts.status ?? "dormente";
  const enrollments: EnrollmentRow[] = Array.from(
    { length: opts.quantas ?? 1 },
    (_, i) => registrationOf(`enr-${i + 1}`, status, opts.maxAttempts ?? 5),
  );


  const trail: EventOfTrail[] = enrollments.map((e) => ({
    enrollment_id: e.id,
    node_id: "espera",
    idempotency_key: "espera:2",
    event_type: "wait_started",
    payload: {},
  }));
  const notices = vi.fn(
    async (item: { organization_id: string; title: string; body: string; ref_id: string }) => undefined,
  );
  const db: AdminClient = {
    async claimDueEnrollments() {
      return enrollments
        .filter((e) => e.next_eval_at !== null && Date.parse(e.next_eval_at) <= now.getTime())
        .map((e) => ({ ...e }));
    },
    loadFlowGraph: async () => GRAPH,
    loadLeadFacts: async () => ({ lead_stage: null, tags: [] }),
    loadEnrollmentEvents: async (id) =>
      trail
        .filter((e) => e.enrollment_id === id)
        .map((e) => ({
          node_id: e.node_id,
          idempotency_key: e.idempotency_key,
          event_type: e.event_type,
          payload: e.payload,
        })),
    loadLastInboundBody: async () => null,
    async insertEnrollmentEvent(e) {


      if (
        trail.some(
          (x) => x.enrollment_id === e.enrollment_id && x.idempotency_key === e.idempotency_key,
        )
      ) {
        return { inserted: false };
      }
      trail.push({
        enrollment_id: e.enrollment_id,
        node_id: e.node_id,
        idempotency_key: e.idempotency_key,
        event_type: e.event_type,
        payload: e.payload,
      });
      return { inserted: true };
    },
    async updateEnrollment(id, org, patch) {


      if (patch.status !== undefined && STATUS_THAT_OCCUPY_SLOT.has(patch.status)) {
        if (slot !== null && slot !== id) throw erroDoPatch(REFUSAL_DO_INDEX);
        slot = id;
      }
      Object.assign(enrollments.find((e) => e.id === id)!, patch);
    },
    loadFlowPointerName: async () => "Prospecção · abordagem por IA",
    insertDeadInboxItem: notices,
    persistirRespostaFollowup: async () => undefined,
  };
  const tick = () => runFollowupTick({ db, clock: () => now, enqueueJob: async () => undefined });
  return {
    inscricoes: enrollments,
    trilha: trail,
    avisos: notices,
    tick,
    inscricao: (id = "enr-1") => enrollments.find((e) => e.id === id)!,
    eventosDe: (id = "enr-1") => trail.filter((e) => e.enrollment_id === id),
    eventosDoTipo: (eventType: string, id = "enr-1") =>
      trail.filter((e) => e.enrollment_id === id && e.event_type === eventType),

    passarPara: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },

    liberarVaga: () => {
      slot = null;
    },

    semearEspera: (sinceISO: string, id = "enr-1") => {
      trail.push({
        enrollment_id: id,
        node_id: "espera",
        idempotency_key: "espera:3:vaga_ocupada",
        event_type: "waiting_for_taken_slot",
        payload: { desde: sinceISO, reavaliar_em: sinceISO },
      });
    },
  };
}

describe("the sleeper wakes up and finds another flow in contact", () => {
  it("⭐ postpone: remains dormant, try again in 1 hour, without wasting an attempt and without warning at the Center", async () => {
    const l = store({ status: "dormente" });
    await l.tick();

    const e = l.inscricao();
    expect(e.status).toBe("dormente");
    expect(e.next_eval_at).toBe(
      new Date(NOW.getTime() + INTERVALO_DA_VAGA_OCUPADA_MS).toISOString(),
    );
    expect(e.attempts).toBe(0);
    expect(e.last_error).toBeNull();
    expect(e.cancel_reason).toBeNull();
    expect(e.completed_at).toBeNull();
    expect(l.avisos).not.toHaveBeenCalled();

    const esperas = l.eventosDoTipo("waiting_for_taken_slot");
    expect(esperas).toHaveLength(1);
    expect(esperas[0]!.payload.desde).toBe(NOW.toISOString());
    expect(esperas[0]!.payload.reavaliar_em).toBe(
      new Date(NOW.getTime() + INTERVALO_DA_VAGA_OCUPADA_MS).toISOString(),
    );
  });

  it("⭐ with attempts at the limit, continues to postpone (the measured outcome was `dead`)", async () => {


    const l = store({ status: "dormente", maxAttempts: 0 });
    await l.tick();

    expect(l.inscricao().status).toBe("dormente");
    expect(l.inscricao().attempts).toBe(0);
    expect(l.avisos).not.toHaveBeenCalled();
  });

  it("Postponing again does not repeat the event, and the `desde` of the first one continues to be valid", async () => {
    const l = store({ status: "dormente" });
    await l.tick();
    const first = l.eventosDoTipo("waiting_for_taken_slot")[0]!;

    l.passarPara(INTERVALO_DA_VAGA_OCUPADA_MS);
    await l.tick();

    const esperas = l.eventosDoTipo("waiting_for_taken_slot");
    expect(esperas).toHaveLength(1);
    expect(esperas[0]!.payload.desde).toBe(first.payload.desde);
    expect(l.inscricao().status).toBe("dormente");
    expect(l.inscricao().next_eval_at).toBe(
      new Date(NOW.getTime() + 2 * INTERVALO_DA_VAGA_OCUPADA_MS).toISOString(),
    );
    expect(l.avisos).not.toHaveBeenCalled();
  });

  it("⭐ with the vacancy free, the SAME registration resumes and advances (without repeating the advancement event)", async () => {
    const l = store({ status: "dormente" });
    await l.tick();
    expect(l.inscricao().status).toBe("dormente");


    l.liberarVaga();
    l.passarPara(INTERVALO_DA_VAGA_OCUPADA_MS);
    await l.tick();

    const e = l.inscricao();
    expect(e.current_node_id).toBe("fim");
    expect(e.status).toBe("active");
    expect(e.cancel_reason).toBeNull();


    expect(l.eventosDoTipo("node_advanced")).toHaveLength(1);
    expect(l.eventosDoTipo("waiting_for_taken_slot")).toHaveLength(1);
    expect(l.avisos).not.toHaveBeenCalled();
  });

  it("two sleepers of the SAME contact on the same tick: one advances, the other delays, and neither dies", async () => {
    const l = store({ status: "dormente", quantas: 2, vaga: null });
    await l.tick();

    const [firstLocal, second] = l.inscricoes;
    expect(firstLocal!.status).toBe("active");
    expect(firstLocal!.current_node_id).toBe("fim");
    expect(second!.status).toBe("dormente");
    expect(second!.next_eval_at).toBe(
      new Date(NOW.getTime() + INTERVALO_DA_VAGA_OCUPADA_MS).toISOString(),
    );

    for (const e of l.inscricoes) {
      expect(e.status).not.toBe("cancelled");
      expect(e.status).not.toBe("dead");
      expect(e.cancel_reason).toBeNull();
      expect(e.completed_at).toBeNull();
    }
    expect(l.eventosDoTipo("waiting_for_taken_slot", "enr-2")).toHaveLength(1);
    expect(l.eventosDoTipo("waiting_for_taken_slot", "enr-1")).toHaveLength(0);
    expect(l.avisos).not.toHaveBeenCalled();
  });

  it("⭐ after waiting 7 days, give up WITH notice at the Center", async () => {
    const l = store({ status: "dormente" });
    l.semearEspera(new Date(NOW.getTime() - 8 * DAY_MS).toISOString());
    await l.tick();

    const e = l.inscricao();
    expect(e.status).toBe("cancelled");
    expect(e.cancel_reason).toBe(MOTIVO_DA_VAGA_OCUPADA_DEMAIS);
    expect(e.next_eval_at).toBeNull();
    expect(e.completed_at).toBe(NOW.toISOString());

    expect(l.avisos).toHaveBeenCalledTimes(1);
    const notice = l.avisos.mock.calls[0]![0];
    expect(notice.title).toBe("A scheduled follow-up couldn't be sent");
    expect(notice.body).toContain("Prospecção · abordagem por IA");
    expect(notice.body).toContain("The flow \"Prospecção · abordagem por IA\" waited 7 days for this contact's other follow-up to finish, and the sending was canceled (enrollment");
    expect(notice.body).toContain("enrollment enr-1");
    expect(notice.body).toContain("Reach the contact another way if it still makes sense.");

    expect(l.eventosDoTipo("gave_up_taken_slot")).toHaveLength(1);

    expect(l.eventosDoTipo("waiting_for_taken_slot")).toHaveLength(1);
  });

  it("the border of the limit is the limit: a minute before, it still postpones", async () => {
    const almost = store({ status: "dormente" });
    almost.semearEspera(
      new Date(NOW.getTime() - (LIMITE_DA_VAGA_OCUPADA_MS - 60_000)).toISOString(),
    );
    await almost.tick();

    expect(almost.inscricao().status).toBe("dormente");
    expect(almost.inscricao().cancel_reason).toBeNull();
    expect(almost.avisos).not.toHaveBeenCalled();

    const inLimit = store({ status: "dormente" });
    inLimit.semearEspera(
      new Date(NOW.getTime() - LIMITE_DA_VAGA_OCUPADA_MS).toISOString(),
    );
    await inLimit.tick();

    expect(inLimit.inscricao().status).toBe("cancelled");
    expect(inLimit.inscricao().cancel_reason).toBe(MOTIVO_DA_VAGA_OCUPADA_DEMAIS);
    expect(inLimit.avisos).toHaveBeenCalledTimes(1);
  });

  it("the same refusal on an application that was ALREADY alive continues to fail with a retry", async () => {
    const l = store({ status: "active" });
    await l.tick();

    const e = l.inscricao();
    expect(e.status).toBe("active");
    expect(e.attempts).toBe(1);
    expect(e.cancel_reason).toBeNull();
    expect(l.eventosDoTipo("waiting_for_taken_slot")).toHaveLength(0);
  });
});

describe("only the refusal of the vacancy index becomes the typed error", () => {
  it("23505 em idx_followup_enrollments_one_live → VagaDoContatoOcupadaError", () => {
    expect(erroDoPatch(REFUSAL_DO_INDEX)).toBeInstanceOf(VagaDoContatoOcupadaError);
  });

  it("23505 OTHER index continues common error", () => {
    const e = erroDoPatch({ code: "23505", message: 'duplicate key value violates unique constraint "outro_indice"' });
    expect(e).not.toBeInstanceOf(VagaDoContatoOcupadaError);
    expect(e.message).toContain("outro_indice");
  });

  it("error without code remains common error, with the original message", () => {
    const e = erroDoPatch({ message: "connection reset" });
    expect(e).not.toBeInstanceOf(VagaDoContatoOcupadaError);
    expect(e.message).toBe("connection reset");
  });
});

describe("the accompaniment track tells you what's going on", () => {

  it("wait says try again every hour, for up to 7 days", () => {
    const r = descreveEvento(
      { id: "e1", node_id: "espera", event_type: "waiting_for_taken_slot", payload: {}, created_at: NOW.toISOString() },
      {},
      "pt-BR",
    );
    expect(r.titulo).toBe("Waiting for the other follow-up on this contact to finish");
    expect(r.detalhe).toBe("tries again every hour, for up to 7 days");
  });

  it("the withdrawal says that the other follow-up occupied the contact for 7 days", () => {
    const r = descreveEvento(
      { id: "e1", node_id: "espera", event_type: "gave_up_taken_slot", payload: {}, created_at: NOW.toISOString() },
      {},
      "pt-BR",
    );
    expect(r.titulo).toBe("Cancelled: another follow-up held the contact for 7 days");
  });
});

describe("the reason for cancellation is written in the language of those who read it", () => {

  it("the accompaniment screen passes the motif through the translator, and does not show it raw", () => {
    const source = readFileSync("app/app/ai/followups/enrollments/[id]/_components/DossieDoFollowup.tsx", "utf8");
    expect(source).toMatch(/\{t\("Reason"\)\}: \{t\(data\.cancel_reason\)\}/);
  });
});
