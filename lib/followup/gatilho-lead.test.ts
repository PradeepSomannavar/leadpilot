import { describe, expect, it } from "vitest";

import type { EventRow } from "@/lib/event-log/dispatcher";
import { ORIGEM_DA_PLANILHA } from "@/lib/leads/planilha";
import type { EnabledFollowupAgent, FollowupGateDb } from "./agent-followup-gate";
import { triggerConfigSchema } from "./api-schemas";
import {
  EVENTO_DE_LEAD_CRIADO,
  aplicaGatilhoDeLead,
  type GatilhoLeadDb,
  type PointerDeLead,
} from "./gatilho-lead";

const ORG = "11111111-1111-1111-1111-111111111111";
const POINTER = "22222222-2222-2222-2222-222222222222";
const AGENT = "33333333-3333-3333-3333-333333333333";
const DEAL = "44444444-4444-4444-4444-444444444444";
const CONTACT = "55555555-5555-5555-5555-555555555555";
const VERSION = "99999999-9999-9999-9999-999999999999";
const ENROLLMENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EVENT = "e0000000-0000-4000-8000-000000000001";

const PIPELINE_OF_CARD = "b1000000-0000-4000-8000-000000000001";
const PIPELINE_OF_FLOW = "b1000000-0000-4000-8000-000000000002";

interface RecordRow {
  contatoConsultado: number;
  enrollments: unknown[];
  eventos: Array<{ event_type: string; payload: Record<string, unknown>; idempotency_key: string }>;
}

function fakeDb(opts: {
  pointers?: PointerDeLead[];
  contato?: string | null;
  pipelineId?: string | null;
  tags?: string[];
  noDeGatilho?: string | null;
  pedeAgente?: boolean;
  jaVivo?: boolean;
  stale?: boolean;
  registro: RecordRow;
}): GatilhoLeadDb {
  return {
    async carregaPointersDeLead() {
      return opts.pointers ?? [];
    },
    async carregaCartaoDoNegocio() {
      opts.registro.contatoConsultado++;
      return {
        contactId: opts.contato === undefined ? CONTACT : opts.contato,
        pipelineId: opts.pipelineId === undefined ? PIPELINE_OF_CARD : opts.pipelineId,
        tags: opts.tags ?? [],
      };
    },
    async carregaNoDeGatilho() {
      if (opts.noDeGatilho === null) return null;
      return { id: opts.noDeGatilho ?? "t1", pedeAgente: opts.pedeAgente ?? true };
    },
    async insereEnrollment(input) {
      if (opts.stale) return { inserted: false, id: null, reason: "stale_origin" };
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
    id: EVENT,
    organization_id: ORG,
    event_type: EVENTO_DE_LEAD_CRIADO,
    entity_kind: "crm_lead",
    entity_id: DEAL,
    payload: {},
    metadata: {},
    consumed_by: [],
    attempts: 0,
    ...over,
  };
}

const pointerArmed: PointerDeLead = {
  id: POINTER,
  organization_id: ORG,
  active_version_id: VERSION,
};

const CLOCK = () => new Date("2026-09-22T15:00:00.000Z");

describe("aplicaGatilhoDeLead — nontriggering cases", () => {
  it("unrelated events are unrecognized", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeLead(
      { db: fakeDb({ pointers: [pointerArmed], registro: reg }), gateDb: fakeGate([]), clock: CLOCK },
      eventLocal({ event_type: "lead.stage_changed" }),
    );
    expect(s.matched).toBe(false);
    expect(reg.enrollments).toHaveLength(0);
    expect(reg.contatoConsultado).toBe(0);
  });

  it("legacy entity_kind lead.created does not arm; automation requires crm_lead", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeLead(
      { db: fakeDb({ pointers: [pointerArmed], registro: reg }), gateDb: fakeGate([]), clock: CLOCK },
      eventLocal({ entity_kind: "lead" }),
    );
    expect(s.matched).toBe(false);
    expect(reg.contatoConsultado).toBe(0);
  });

  it("spreadsheet imports do not enroll or trigger mass outreach", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeLead(
      {
        db: fakeDb({ pointers: [pointerArmed], pedeAgente: false, registro: reg }),
        gateDb: fakeGate([]),
        clock: CLOCK,
      },
      eventLocal({ metadata: { via: ORIGEM_DA_PLANILHA } }),
    );
    expect(s.vindos_de_planilha).toBe(1);
    expect(s.enrolled).toBe(0);
    expect(reg.enrollments).toHaveLength(0);
    expect(reg.contatoConsultado).toBe(0);
  });

  it("unarmed flows avoid deal queries", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeLead(
      { db: fakeDb({ pointers: [], registro: reg }), gateDb: fakeGate([]), clock: CLOCK },
      eventLocal(),
    );
    expect(s.matched).toBe(true);
    expect(s.pointers_armados).toBe(0);
    expect(reg.contatoConsultado).toBe(0);
  });
});

describe("aplicaGatilhoDeLead — enrollment", () => {
  it("AI graphs without published agents cannot enroll", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeLead(
      { db: fakeDb({ pointers: [pointerArmed], registro: reg }), gateDb: fakeGate([]), clock: CLOCK },
      eventLocal(),
    );
    expect(s.pointers_barrados_pelo_gate).toBe(1);
    expect(s.enrolled).toBe(0);
  });

  it("fixed-text graphs enroll agentless", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeLead(
      {
        db: fakeDb({ pointers: [pointerArmed], pedeAgente: false, registro: reg }),
        gateDb: fakeGate([]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.enrolled).toBe(1);
    expect(reg.enrollments[0]).toMatchObject({ agent_id: null, contact_id: CONTACT, current_node_id: "t1" });
    expect(reg.enrollments[0]).not.toHaveProperty("next_eval_at");
  });

  it("records event_log provenance", async () => {
    const reg = record();
    await aplicaGatilhoDeLead(
      {
        db: fakeDb({ pointers: [pointerArmed], registro: reg }),
        gateDb: fakeGate([{ agentId: AGENT, pointerIds: [POINTER] }]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(reg.eventos).toEqual([
      {
        event_type: "enrolled_by_lead_created",
        payload: { lead_id: DEAL, event_log_id: EVENT },
        idempotency_key: `gatilho-lead:${EVENT}`,
      },
    ]);
  });

  it("already-live contacts skip without provenance", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeLead(
      {
        db: fakeDb({ pointers: [pointerArmed], jaVivo: true, registro: reg }),
        gateDb: fakeGate([{ agentId: AGENT, pointerIds: [POINTER] }]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.skipped_existing).toBe(1);
    expect(reg.eventos).toHaveLength(0);
  });

  it("stale origins count separately from already-live contacts", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeLead(
      {
        db: fakeDb({ pointers: [pointerArmed], stale: true, registro: reg }),
        gateDb: fakeGate([{ agentId: AGENT, pointerIds: [POINTER] }]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.skipped_stale_origin).toBe(1);
    expect(s.skipped_existing).toBe(0);
  });

  it("contactless deals are counted", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeLead(
      {
        db: fakeDb({ pointers: [pointerArmed], contato: null, registro: reg }),
        gateDb: fakeGate([{ agentId: AGENT, pointerIds: [POINTER] }]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.sem_contato).toBe(1);
    expect(s.enrolled).toBe(0);
  });
});

describe("aplicaGatilhoDeLead — assisted AI mode (doc 301 = B)", () => {
  const MARK = { actor_type: "ai_agent", actor_id: "ag-1", actor_operation_mode: "assisted" };

  it("assisted new-deal marker prevents enrollment and counts held flows", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeLead(
      { db: fakeDb({ pointers: [pointerArmed], pedeAgente: false, registro: reg }), gateDb: fakeGate([]), clock: CLOCK },
      eventLocal({ metadata: MARK }),
    );
    expect(s.enrolled).toBe(0);
    expect(s.parados_no_assistido).toBe(1);
    expect(reg.enrollments).toHaveLength(0);
  });

  it("INHERITED assisted markers also hold execution", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeLead(
      { db: fakeDb({ pointers: [pointerArmed], pedeAgente: false, registro: reg }), gateDb: fakeGate([]), clock: CLOCK },
      eventLocal({ metadata: { actor_type: "webhook_source", actor_id: "rule-1", actor_operation_mode: "assisted" } }),
    );
    expect(s.parados_no_assistido).toBe(1);
    expect(reg.enrollments).toHaveLength(0);
  });

  it("CONTROL: identical unmarked rows enroll", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeLead(
      { db: fakeDb({ pointers: [pointerArmed], pedeAgente: false, registro: reg }), gateDb: fakeGate([]), clock: CLOCK },
      eventLocal({ metadata: { actor_type: "ai_agent", actor_id: "ag-1" } }),
    );
    expect(s.enrolled).toBe(1);
    expect(s.parados_no_assistido).toBeUndefined();
  });
});

describe("aplicaGatilhoDeLead — pipeline and tag filters (#4587)", () => {
  const withFilter = (filter: PointerDeLead["filtro"]): PointerDeLead => ({
    ...pointerArmed,
    filtro: filter,
  });

  it("PIPELINE filter excludes cards created elsewhere", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeLead(
      {
        db: fakeDb({
          pointers: [withFilter({ pipelineId: PIPELINE_OF_FLOW })],
          pipelineId: PIPELINE_OF_CARD,
          pedeAgente: false,
          registro: reg,
        }),
        gateDb: fakeGate([]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.enrolled).toBe(0);
    expect(s.fora_do_filtro).toBe(1);
    expect(reg.enrollments).toHaveLength(0);
  });

  it("TAG filter excludes untagged cards", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeLead(
      {
        db: fakeDb({
          pointers: [withFilter({ tag: "vip" })],
          tags: ["lead-frio"],
          pedeAgente: false,
          registro: reg,
        }),
        gateDb: fakeGate([]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.enrolled).toBe(0);
    expect(s.fora_do_filtro).toBe(1);
    expect(reg.enrollments).toHaveLength(0);
  });

  it("matching pipeline and case-insensitive tag enrolls", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeLead(
      {
        db: fakeDb({
          pointers: [withFilter({ pipelineId: PIPELINE_OF_CARD, tag: "VIP" })],
          pipelineId: PIPELINE_OF_CARD,
          tags: ["vip"],
          pedeAgente: false,
          registro: reg,
        }),
        gateDb: fakeGate([]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.enrolled).toBe(1);
    expect(s.fora_do_filtro).toBeUndefined();
    expect(reg.enrollments).toHaveLength(1);
  });

  it("absent filters preserve enrollment for every card", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeLead(
      {
        db: fakeDb({ pointers: [pointerArmed], pipelineId: PIPELINE_OF_CARD, tags: [], pedeAgente: false, registro: reg }),
        gateDb: fakeGate([]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.enrolled).toBe(1);
    expect(s.fora_do_filtro).toBeUndefined();
    expect(reg.enrollments).toHaveLength(1);
  });

  it("wiring accepts both fields and absent params", () => {
    expect(
      triggerConfigSchema.safeParse({
        kind: "lead_created",
        params: { pipeline_id: PIPELINE_OF_FLOW, tag: "vip" },
      }).success,
    ).toBe(true);
    expect(triggerConfigSchema.safeParse({ kind: "lead_created" }).success).toBe(true);
    expect(
      triggerConfigSchema.safeParse({ kind: "lead_created", params: { funil: "x" } }).success,
    ).toBe(false);
  });
});
