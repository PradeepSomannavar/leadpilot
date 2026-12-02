import { describe, expect, it } from "vitest";

import {
  applyReactivityEvent,
  type LiveEnrollmentRef,
  type ReactivityAdminClient,
} from "./reactivity";
import type { EnrollmentPatch } from "./engine";
import type { EventRow } from "@/lib/event-log/dispatcher";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const STAGE_BUDGET = "33333333-3333-4333-8333-333333333333";
const STAGE_NEGOTIATION = "44444444-4444-4444-8444-444444444444";
const NOW = "2026-11-05T12:00:00.000Z";

interface Change {
  organization_id: string;
  enrollment_id: string;
  contact_id: string;
  etapa_de_origem: string;
  etapa_de_destino: string;
}

interface Spy {
  eventos: Array<{ event_type: string; enrollment_id: string; idempotency_key: string; payload: Record<string, unknown> }>;
  patches: Array<{ id: string; patch: EnrollmentPatch }>;
  mudancas: Change[];
}

type MoveResult = { ok: true } | { ok: false; motivo: "sem_negocio_na_etapa" | "recusado"; erro?: string };

function buildDb(
  enrollments: LiveEnrollmentRef[],
  opts: {

    resultado?: MoveResult | null;
    /** Chaves idempotentes que o banco já tem (re-drain). */
    jaAplicadas?: string[];
  } = {},
): { db: ReactivityAdminClient; espiao: Spy } {
  const spy: Spy = { eventos: [], patches: [], mudancas: [] };
  const applied = new Set(opts.jaAplicadas ?? []);
  const result = opts.resultado === undefined ? ({ ok: true } as const) : opts.resultado;

  const db: ReactivityAdminClient = {
    async loadConversationContactId() {
      return CONTACT;
    },
    async loadContactBlocked() {
      return false;
    },
    async loadLiveEnrollmentsForContact(_org, _contact, statuses) {
      const allowed = statuses ?? ["active", "waiting_reply", "paused_handoff"];
      return enrollments.filter((e) => allowed.includes(e.status));
    },
    async insertEnrollmentEvent(event) {
      if (applied.has(event.idempotency_key)) return { inserted: false };
      applied.add(event.idempotency_key);
      spy.eventos.push({
        event_type: event.event_type,
        enrollment_id: event.enrollment_id,
        idempotency_key: event.idempotency_key,
        payload: event.payload,
      });
      return { inserted: true };
    },
    async updateEnrollment(id, _org, patch) {
      spy.patches.push({ id, patch });
    },
    async agoraNoBanco() {
      return NOW;
    },
  };

  if (result !== null) {
    db.moverCardAoResponder = async (input) => {
      spy.mudancas.push(input);
      return result;
    };
  }

  return { db, espiao: spy };
}


function triggerOfStage(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: "stage_change",
    params: { stage_id: STAGE_BUDGET },
    ...extra,
  };
}

function enrollment(over: Partial<LiveEnrollmentRef> = {}): LiveEnrollmentRef {
  return {
    id: "enr-1",
    status: "waiting_reply",
    current_node_id: "w1",
    steps_taken: 1,
    pointer_id: "ptr-1",
    handoff_policy: "pause",
    trigger_config: triggerOfStage({ move_to_stage_on_reply: STAGE_NEGOTIATION }),
    updated_at: "2026-11-01T12:00:00.000Z",
    ...over,
  };
}

function eventOfInbound(over: Partial<EventRow> = {}): EventRow {
  return {
    id: "55555555-5555-4555-8555-555555555555",
    organization_id: ORG,
    event_type: "message.received",
    entity_kind: "message",
    entity_id: null,
    payload: { contact_id: CONTACT, direction: "inbound", sent_at: NOW },
    metadata: {},
    consumed_by: [],
    attempts: 0,
    created_at: NOW,
    ...over,
  } as EventRow;
}

describe("replies move cards to chosen stages (#3974)", () => {
  it("customer replies move trigger-stage cards to configured destinations", async () => {
    const { db, espiao: spyLocal } = buildDb([enrollment()]);

    await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());

    expect(spyLocal.mudancas).toEqual([
      {
        organization_id: ORG,
        enrollment_id: "enr-1",
        contact_id: CONTACT,
        etapa_de_origem: STAGE_BUDGET,
        etapa_de_destino: STAGE_NEGOTIATION,
      },
    ]);

    expect(spyLocal.eventos.map((e) => e.event_type)).toContain("move_to_stage_on_reply");
  });

  it("applies to active timer waits as well as waiting_reply", async () => {
    const { db, espiao: spyLocal2 } = buildDb([enrollment({ status: "active" })]);

    await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());

    expect(spyLocal2.mudancas).toHaveLength(1);
  });

  it("absent preference moves no cards", async () => {
    const { db, espiao: spyLocal3 } = buildDb([enrollment({ trigger_config: triggerOfStage() })]);

    await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());

    expect(spyLocal3.mudancas).toEqual([]);
    expect(spyLocal3.eventos.map((e) => e.event_type)).not.toContain("move_to_stage_on_reply");
  });
});

describe("opposite cases — invariants new preference must preserve (#3974)", () => {
  it("cancel-on-reply retains identical cancellation behavior", async () => {
    const { db, espiao: spyLocal4 } = buildDb([enrollment({ trigger_config: triggerOfStage({ cancel_on_reply: true }) })]);

    await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());

    expect(spyLocal4.patches).toHaveLength(1);
    expect(spyLocal4.patches[0]!.patch).toMatchObject({
      status: "cancelled",
      outcome: "replied",
      cancel_reason: "cancel_on_reply",
    });
    expect(spyLocal4.mudancas).toEqual([]);
  });

  it("BOTH options move card AND cancel enrollment", async () => {
    const { db, espiao: spyLocal5 } = buildDb([
      enrollment({ trigger_config: triggerOfStage({ cancel_on_reply: true, move_to_stage_on_reply: STAGE_NEGOTIATION }) }),
    ]);

    await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());

    expect(spyLocal5.mudancas).toHaveLength(1);
    expect(spyLocal5.patches[0]!.patch).toMatchObject({ cancel_reason: "cancel_on_reply" });
  });

  it("missing trigger-stage deals preserve automation and trace reason", async () => {
    const { db, espiao: spyLocal6 } = buildDb([enrollment()], { resultado: { ok: false, motivo: "sem_negocio_na_etapa" } });

    const summary = await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());

    expect(summary.matched).toBe(true);


    expect(spyLocal6.patches.some((p) => p.patch.status === "cancelled")).toBe(false);
    const failure = spyLocal6.eventos.find((e) => e.event_type === "move_to_stage_on_reply_failed");
    expect(failure?.payload).toMatchObject({ motivo: "sem_negocio_na_etapa" });
  });

  it("rejected destinations record failures instead of silence", async () => {
    const { db, espiao: spyLocal7 } = buildDb([enrollment()], {
      resultado: { ok: false, motivo: "recusado", erro: "Etapa não encontrada" },
    });

    await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());

    const failureLocal = spyLocal7.eventos.find((e) => e.event_type === "move_to_stage_on_reply_failed");
    expect(failureLocal?.payload).toMatchObject({ motivo: "recusado", erro: "Etapa não encontrada" });
  });

  it("replaying SAME event never moves cards twice", async () => {
    const eventLocal = eventOfInbound();
    const key = `reactivity:${eventLocal.id}:enr-1:move_to_stage`;

    const { db, espiao: spyLocal8 } = buildDb([enrollment()], { jaAplicadas: [key] });

    await applyReactivityEvent(db, () => new Date(NOW), eventLocal);

    expect(spyLocal8.mudancas).toEqual([]);
  });

  it("TEAM messages trigger nothing", async () => {
    const { db, espiao: spyLocal9 } = buildDb([enrollment()]);

    const summaryLocal = await applyReactivityEvent(
      db,
      () => new Date(NOW),
      eventOfInbound({ event_type: "message.sent" }),
    );

    expect(summaryLocal.matched).toBe(false);
    expect(spyLocal9.mudancas).toEqual([]);
  });

  it("recovered messages produce no new movement effects", async () => {
    const { db, espiao: spyLocal10 } = buildDb([enrollment()]);

    await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound(), { semAcordar: true });

    expect(spyLocal10.mudancas).toEqual([]);
  });

  it("nonstage triggers never move cards despite manually stored fields", async () => {
    const { db, espiao: spyLocal11 } = buildDb([
      enrollment({ trigger_config: { kind: "manual", move_to_stage_on_reply: STAGE_NEGOTIATION } }),
    ]);

    await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());

    expect(spyLocal11.mudancas).toEqual([]);
  });
});
