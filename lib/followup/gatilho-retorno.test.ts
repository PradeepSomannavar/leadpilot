import { describe, expect, it } from "vitest";

import type { EventRow } from "@/lib/event-log/dispatcher";
import type { EnabledFollowupAgent, FollowupGateDb } from "./agent-followup-gate";
import {
  EVENTO_DE_RETORNO,
  aplicaGatilhoDeRetorno,
  type EstadoDaConversaDeRetorno,
  type GatilhoRetornoDb,
  type PointerDeRetorno,
} from "./gatilho-retorno";

const ORG = "11111111-1111-1111-1111-111111111111";
const POINTER = "22222222-2222-2222-2222-222222222222";
const AGENT = "33333333-3333-3333-3333-333333333333";
const CONTACT = "55555555-5555-5555-5555-555555555555";
const CONVERSATION = "66666666-6666-6666-6666-666666666666";
const MESSAGE = "77777777-7777-7777-7777-777777777777";
const VERSION = "99999999-9999-9999-9999-999999999999";
const ENROLLMENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";


const NUMBER_A = "aaaa1111-0000-4000-8000-00000000000a";
const NUMBER_B = "bbbb2222-0000-4000-8000-00000000000b";
const AGENT_OF_A = "1a000000-0000-4000-8000-00000000000a";
const AGENT_OF_B = "2b000000-0000-4000-8000-00000000000b";

const NOW = new Date("2026-09-20T12:00:00.000Z");
const CLOCK = () => NOW;

interface RecordRow {
  enrollments: unknown[];
  eventos: Array<{ event_type: string; payload: Record<string, unknown>; idempotency_key: string }>;
}

function fakeDb(opts: {
  pointers?: PointerDeRetorno[];
  anterior?: Date | null;
  estado?: EstadoDaConversaDeRetorno | null;
  vivo?: { pointer_id: string } | null;
  noDeGatilho?: string | null;
  pedeAgente?: boolean;
  jaVivoInsert?: boolean;

  canal?: string | null;
  registro: RecordRow;
}): GatilhoRetornoDb {
  return {
    async carregaPointersDeRetorno() {
      return opts.pointers ?? [];
    },
    async carregaInboundAnterior() {
      return opts.anterior === undefined ? new Date(NOW.getTime() - 2 * 24 * 60 * 60_000) : opts.anterior;
    },
    async carregaEstadoDaConversa() {
      return (
        opts.estado ?? {
          is_group: false,
          is_blocked: false,
          force_human: false,
          assignee_kind: "ai",
          bot_silenced_until: null,
          tags: [],
        }
      );
    },
    async carregaEnrollmentVivo() {
      return opts.vivo ?? null;
    },
    async carregaCanalDaConversa() {
      return opts.canal ?? null;
    },
    async carregaNoDeGatilho() {
      if (opts.noDeGatilho === null) return null;
      return { id: opts.noDeGatilho ?? "t1", pedeAgente: opts.pedeAgente ?? true };
    },
    async insereEnrollment(input) {
      if (opts.jaVivoInsert) return { inserted: false, id: null };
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
  return { enrollments: [], eventos: [] };
}

function eventLocal(over: Partial<EventRow> = {}): EventRow {
  return {
    id: "e0000000-0000-4000-8000-000000000001",
    organization_id: ORG,
    event_type: EVENTO_DE_RETORNO,
    entity_kind: "message",
    entity_id: MESSAGE,
    payload: { contact_id: CONTACT, conversation_id: CONVERSATION, message_id: MESSAGE },
    metadata: {},
    consumed_by: [],
    attempts: 0,
    ...over,
  };
}

const pointerArmed: PointerDeRetorno = {
  id: POINTER,
  organization_id: ORG,
  active_version_id: VERSION,
  threshold_minutes: 1440,
  segments: [],
};

describe("aplicaGatilhoDeRetorno — nontriggering cases", () => {
  it("unrelated event types are unrecognized", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeRetorno(
      {
        db: fakeDb({ pointers: [pointerArmed], registro: reg }),
        gateDb: fakeGate([]),
        clock: CLOCK,
      },
      eventLocal({ event_type: "lead.created" }),
    );
    expect(s.matched).toBe(false);
    expect(reg.enrollments).toHaveLength(0);
  });

  it("first-ever inbound is not a return", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeRetorno(
      {
        db: fakeDb({
          pointers: [pointerArmed],
          anterior: null,
          registro: reg,
        }),
        gateDb: fakeGate([{ agentId: AGENT, pointerIds: [POINTER] }]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.matched).toBe(true);
    expect(s.skipped_gap).toBe(1);
    expect(reg.enrollments).toHaveLength(0);
  });

  it("below-threshold gaps do not trigger", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeRetorno(
      {
        db: fakeDb({
          pointers: [pointerArmed],
          anterior: new Date(NOW.getTime() - 1439 * 60_000),
          registro: reg,
        }),
        gateDb: fakeGate([{ agentId: AGENT, pointerIds: [POINTER] }]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.enrolled).toBe(0);
    expect(s.skipped_gap).toBe(1);
  });

  it("human control prevents triggers", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeRetorno(
      {
        db: fakeDb({
          pointers: [pointerArmed],
          estado: {
            is_group: false,
            is_blocked: false,
            force_human: true,
            assignee_kind: "ai",
            bot_silenced_until: null,
            tags: [],
          },
          registro: reg,
        }),
        gateDb: fakeGate([{ agentId: AGENT, pointerIds: [POINTER] }]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.skipped_humano).toBe(1);
    expect(reg.enrollments).toHaveLength(0);
  });

  it("another live flow occupies the sole slot", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeRetorno(
      {
        db: fakeDb({
          pointers: [pointerArmed],
          vivo: { pointer_id: "outro-pointer" },
          registro: reg,
        }),
        gateDb: fakeGate([{ agentId: AGENT, pointerIds: [POINTER] }]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.skipped_existing).toBe(1);
    expect(reg.enrollments).toHaveLength(0);
  });
});

describe("aplicaGatilhoDeRetorno — triggering cases", () => {
  it("enrolls with provenance and omits next_eval_at", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeRetorno(
      {
        db: fakeDb({ pointers: [pointerArmed], registro: reg }),
        gateDb: fakeGate([{ agentId: AGENT, pointerIds: [POINTER] }]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.enrolled).toBe(1);
    expect(reg.enrollments[0]).not.toHaveProperty("next_eval_at");
    expect(reg.eventos[0]?.event_type).toBe("enrolled_by_inbound_after_silence");
    expect(reg.eventos[0]?.payload.threshold_minutes).toBe(1440);
  });

  it("agentless fixed-text graphs enroll with null agent_id", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeRetorno(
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

  it("AI graphs without agents are blocked", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeRetorno(
      {
        db: fakeDb({ pointers: [pointerArmed], pedeAgente: true, registro: reg }),
        gateDb: fakeGate([]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.enrolled).toBe(0);
    expect(s.pointers_barrados_pelo_gate).toBe(1);
    expect(reg.enrollments).toHaveLength(0);
  });
});

describe("#3852 — returns belong to ONE number and use its persona", () => {
  it("number B returns pin B's published agent, not lowest UUID", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeRetorno(
      {
        db: fakeDb({ pointers: [pointerArmed], canal: NUMBER_B, registro: reg }),
        gateDb: fakeGate([
          { agentId: AGENT_OF_A, pointerIds: [POINTER], channelSessionIds: [NUMBER_A] },
          { agentId: AGENT_OF_B, pointerIds: [POINTER], channelSessionIds: [NUMBER_B] },
        ]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.enrolled).toBe(1);
    expect(reg.enrollments[0]).toMatchObject({ agent_id: AGENT_OF_B, conversation_id: CONVERSATION });
  });

  it("unarmed-number returns BLOCK instead of borrowing another number's agent", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeRetorno(
      {
        db: fakeDb({ pointers: [pointerArmed], canal: NUMBER_B, registro: reg }),
        gateDb: fakeGate([{ agentId: AGENT_OF_A, pointerIds: [POINTER], channelSessionIds: [NUMBER_A] }]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.pointers_barrados_pelo_gate).toBe(1);
    expect(reg.enrollments).toHaveLength(0);
  });

  it("channel-unaware adapters retain organization-based decisions", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeRetorno(
      {
        db: fakeDb({ pointers: [pointerArmed], registro: reg }),
        gateDb: fakeGate([{ agentId: AGENT, pointerIds: [POINTER] }]),
        clock: CLOCK,
      },
      eventLocal(),
    );
    expect(s.enrolled).toBe(1);
    expect(reg.enrollments[0]).toMatchObject({ agent_id: AGENT });
  });
});
