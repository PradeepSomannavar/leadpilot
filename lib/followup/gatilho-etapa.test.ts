import { describe, expect, it } from "vitest";

import type { EventRow } from "@/lib/event-log/dispatcher";
import type { EnabledFollowupAgent, FollowupGateDb } from "./agent-followup-gate";
import {
  EVENTO_DE_ETAPA,
  aplicaGatilhoDeEtapa,
  type GatilhoEtapaDb,
  type PointerDeEtapa,
} from "./gatilho-etapa";

const ORG = "11111111-1111-1111-1111-111111111111";
const POINTER = "22222222-2222-2222-2222-222222222222";
const AGENT = "33333333-3333-3333-3333-333333333333";
const DEAL = "44444444-4444-4444-4444-444444444444";
const CONTACT = "55555555-5555-5555-5555-555555555555";
const STAGE_DESTINATION = "66666666-6666-6666-6666-666666666666";
const STAGE_ORIGIN = "77777777-7777-7777-7777-777777777777";
const OTHER_STAGE = "88888888-8888-8888-8888-888888888888";
const VERSION = "99999999-9999-9999-9999-999999999999";
const ENROLLMENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

interface RecordRow {
  contatoConsultado: number;
  enrollments: unknown[];
  eventos: Array<{ event_type: string; payload: Record<string, unknown>; idempotency_key: string }>;
}

function fakeDb(opts: {
  pointers?: PointerDeEtapa[];
  contato?: string | null;
  noDeGatilho?: string | null;
  pedeAgente?: boolean;
  jaVivo?: boolean;
  registro: RecordRow;
}): GatilhoEtapaDb {
  return {
    async carregaPointersDeEtapa() {
      return opts.pointers ?? [];
    },
    async carregaContatoDoNegocio() {
      opts.registro.contatoConsultado++;
      return opts.contato === undefined ? CONTACT : opts.contato;
    },
    async carregaNoDeGatilho() {
      if (opts.noDeGatilho === null) return null;
      return { id: opts.noDeGatilho ?? "t1", pedeAgente: opts.pedeAgente ?? true };
    },
    async insereEnrollment(input) {
      if (opts.jaVivo) return { inserted: false, id: null };
      opts.registro.enrollments.push(input);
      return { inserted: true, id: ENROLLMENT };
    },
    async insereEventoDoEnrollment(event) {
      opts.registro.eventos.push({
        event_type: event.event_type,
        payload: event.payload,
        idempotency_key: event.idempotency_key,
      });
    },
  };
}

function fakeGate(agents: EnabledFollowupAgent[]): FollowupGateDb {
  return {
    async loadEnabledPublishedFollowupAgents() {
      return agents;
    },
  };
}

function record(): RecordRow {
  return { contatoConsultado: 0, enrollments: [], eventos: [] };
}

function eventLocal(over: Partial<EventRow> = {}): EventRow {
  return {
    id: "e0000000-0000-4000-8000-000000000001",
    organization_id: ORG,
    event_type: EVENTO_DE_ETAPA,
    entity_kind: "crm_lead",
    entity_id: DEAL,
    payload: { from_stage_id: STAGE_ORIGIN, to_stage_id: STAGE_DESTINATION },
    metadata: {},
    consumed_by: [],
    attempts: 0,
    ...over,
  };
}

const pointerArmed: PointerDeEtapa = {
  id: POINTER,
  organization_id: ORG,
  active_version_id: VERSION,
  stage_id: STAGE_DESTINATION,
};

const CLOCK = () => new Date("2026-08-10T12:00:00.000Z");

describe("aplicaGatilhoDeEtapa — nontriggering cases", () => {
  it("unrelated event types are unrecognized", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeEtapa(
      { db: fakeDb({ pointers: [pointerArmed], registro: reg }), gateDb: fakeGate([]), clock: CLOCK },
      eventLocal({ event_type: "lead.created" }),
    );
    expect(s.matched).toBe(false);
    expect(reg.enrollments).toHaveLength(0);
  });

  it("missing destination stage is unrecognized", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeEtapa(
      { db: fakeDb({ pointers: [pointerArmed], registro: reg }), gateDb: fakeGate([]), clock: CLOCK },
      eventLocal({ payload: { from_stage_id: STAGE_ORIGIN } }),
    );
    expect(s.matched).toBe(false);
  });

  it("missing deal entity_id is unrecognized", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeEtapa(
      { db: fakeDb({ pointers: [pointerArmed], registro: reg }), gateDb: fakeGate([]), clock: CLOCK },
      eventLocal({ entity_id: null }),
    );
    expect(s.matched).toBe(false);
  });

  it("pointers armed for OTHER stages do not trigger", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeEtapa(
      {
        db: fakeDb({ pointers: [{ ...pointerArmed, stage_id: OTHER_STAGE }], registro: reg }),
        gateDb: fakeGate([{ agentId: AGENT, pointerIds: [POINTER] }]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.matched).toBe(true);
    expect(s.pointers_armados).toBe(0);
    expect(s.enrolled).toBe(0);
  });

  it("unarmed flows avoid contact lookups for ordinary card moves", async () => {
    const reg = record();
    await aplicaGatilhoDeEtapa(
      { db: fakeDb({ pointers: [], registro: reg }), gateDb: fakeGate([]), clock: CLOCK },
      eventLocal(),
    );
    expect(reg.contatoConsultado).toBe(0);
  });
});

describe("aplicaGatilhoDeEtapa — agent gate", () => {
  it("no published arming agent means zero enrollments and counted rejection", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeEtapa(
      { db: fakeDb({ pointers: [pointerArmed], registro: reg }), gateDb: fakeGate([]), clock: CLOCK },
      eventLocal(),
    );
    expect(s.pointers_barrados_pelo_gate).toBe(1);
    expect(s.enrolled).toBe(0);
    expect(reg.enrollments).toHaveLength(0);
  });

  it("agents arming OTHER flows cannot authorize this flow", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeEtapa(
      {
        db: fakeDb({ pointers: [pointerArmed], registro: reg }),
        gateDb: fakeGate([{ agentId: AGENT, pointerIds: ["outro-pointer"] }]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.pointers_barrados_pelo_gate).toBe(1);
    expect(s.enrolled).toBe(0);
  });

  it("agentless fixed-text graphs enroll with null agent_id", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeEtapa(
      {
        db: fakeDb({ pointers: [pointerArmed], pedeAgente: false, registro: reg }),
        gateDb: fakeGate([]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.enrolled).toBe(1);
    expect(s.pointers_barrados_pelo_gate).toBe(0);
    expect(reg.enrollments[0]).toMatchObject({ agent_id: null });
  });
});

describe("aplicaGatilhoDeEtapa — resulting enrollment", () => {
  it("armed authorized flows enroll at trigger node with pinned agent", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeEtapa(
      {
        db: fakeDb({ pointers: [pointerArmed], registro: reg }),
        gateDb: fakeGate([{ agentId: AGENT, pointerIds: [POINTER] }]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.enrolled).toBe(1);
    expect(reg.enrollments).toEqual([
      {
        event_id: eventLocal().id,
        organization_id: ORG,
        pointer_id: POINTER,
        version_id: VERSION,
        contact_id: CONTACT,
        current_node_id: "t1",
        agent_id: AGENT,
      },
    ]);
  });

  it("records source deal, source/destination stages and event_log row provenance", async () => {
    const reg = record();
    await aplicaGatilhoDeEtapa(
      {
        db: fakeDb({ pointers: [pointerArmed], registro: reg }),
        gateDb: fakeGate([{ agentId: AGENT, pointerIds: [POINTER] }]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(reg.eventos).toEqual([
      {
        event_type: "enrolled_by_stage_change",
        payload: {
          lead_id: DEAL,
          from_stage_id: STAGE_ORIGIN,
          to_stage_id: STAGE_DESTINATION,
          event_log_id: "e0000000-0000-4000-8000-000000000001",
        },
        idempotency_key: "gatilho-etapa:e0000000-0000-4000-8000-000000000001",
      },
    ]);
  });

  it("already-live contacts silently skip without orphan provenance", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeEtapa(
      {
        db: fakeDb({ pointers: [pointerArmed], jaVivo: true, registro: reg }),
        gateDb: fakeGate([{ agentId: AGENT, pointerIds: [POINTER] }]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.enrolled).toBe(0);
    expect(s.skipped_existing).toBe(1);
    expect(reg.eventos).toHaveLength(0);
  });

  it("contactless deals are COUNTED, not swallowed", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeEtapa(
      {
        db: fakeDb({ pointers: [pointerArmed], contato: null, registro: reg }),
        gateDb: fakeGate([{ agentId: AGENT, pointerIds: [POINTER] }]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.sem_contato).toBe(1);
    expect(s.enrolled).toBe(0);
    expect(reg.enrollments).toHaveLength(0);
  });

  it("two flows armed at SAME stage are each gated", async () => {
    const reg = record();
    const other = { ...pointerArmed, id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
    const s = await aplicaGatilhoDeEtapa(
      {
        db: fakeDb({ pointers: [pointerArmed, other], registro: reg }),
        gateDb: fakeGate([{ agentId: AGENT, pointerIds: [POINTER] }]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.pointers_armados).toBe(2);
    expect(s.enrolled).toBe(1);
    expect(s.pointers_barrados_pelo_gate).toBe(1);
  });
});

describe("aplicaGatilhoDeEtapa — assisted AI mode (doc 301 = B)", () => {
  const MARK = { actor_type: "ai_agent", actor_id: "ag-1", actor_operation_mode: "assisted" };

  it("assisted stage marker prevents enrollment and counts held flows", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeEtapa(
      { db: fakeDb({ pointers: [pointerArmed], pedeAgente: false, registro: reg }), gateDb: fakeGate([]), clock: CLOCK },
      eventLocal({ metadata: MARK }),
    );
    expect(s.enrolled).toBe(0);
    expect(s.parados_no_assistido).toBe(1);
    expect(reg.enrollments).toHaveLength(0);
  });

  it("INHERITED assisted markers also hold execution", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeEtapa(
      { db: fakeDb({ pointers: [pointerArmed], pedeAgente: false, registro: reg }), gateDb: fakeGate([]), clock: CLOCK },
      eventLocal({ metadata: { actor_type: "webhook_source", actor_id: "rule-1", actor_operation_mode: "assisted" } }),
    );
    expect(s.parados_no_assistido).toBe(1);
    expect(reg.enrollments).toHaveLength(0);
  });

  it("CONTROL: identical unmarked rows enroll", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeEtapa(
      { db: fakeDb({ pointers: [pointerArmed], pedeAgente: false, registro: reg }), gateDb: fakeGate([]), clock: CLOCK },
      eventLocal({ metadata: { actor_type: "ai_agent", actor_id: "ag-1" } }),
    );
    expect(s.enrolled).toBe(1);
    expect(s.parados_no_assistido).toBeUndefined();
  });
});
