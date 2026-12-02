import { describe, expect, it } from "vitest";

import type { EventRow } from "@/lib/event-log/dispatcher";
import type { EnabledFollowupAgent, FollowupGateDb } from "./agent-followup-gate";
import {
  EVENTO_CASO_ABERTO,
  EVENTO_CASO_FECHADO,
  IDADE_MAXIMA_MS,
  aplicaGatilhoDeCaso,
  type GatilhoCasoDb,
  type PointerDeCaso,
} from "./gatilho-caso";

const ORG = "11111111-1111-1111-1111-111111111111";
const POINTER = "22222222-2222-2222-2222-222222222222";
const AGENT = "33333333-3333-3333-3333-333333333333";
const CONVERSATION = "44444444-4444-4444-4444-444444444444";
const CONTACT = "55555555-5555-5555-5555-555555555555";
const CASE = "66666666-6666-6666-6666-666666666666";
const VERSION = "99999999-9999-9999-9999-999999999999";
const ENROLLMENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";


const NUMBER_A = "aaaa1111-0000-4000-8000-00000000000a";
const NUMBER_B = "bbbb2222-0000-4000-8000-00000000000b";
const AGENT_OF_A = "1a000000-0000-4000-8000-00000000000a";
const AGENT_OF_B = "2b000000-0000-4000-8000-00000000000b";

const NOW = new Date("2026-08-11T12:00:00.000Z");

interface RecordRow {
  contatoConsultado: number;
  enrollments: Array<Record<string, unknown>>;
  eventos: Array<{ event_type: string; payload: Record<string, unknown>; idempotency_key: string }>;
  cancelados: string[];
}

function record(): RecordRow {
  return { contatoConsultado: 0, enrollments: [], eventos: [], cancelados: [] };
}

function fakeDb(opts: {
  pointers?: PointerDeCaso[];
  contato?: string | null;
  noDeGatilho?: string | null;
  pedeAgente?: boolean;
  jaVivo?: boolean;
  stale?: boolean;
  vivos?: Array<{ id: string; current_node_id: string | null }>;
  cancelaFalha?: boolean;

  canal?: string | null;
  reg: RecordRow;
}): GatilhoCasoDb {
  return {
    async carregaPointersDeCaso() {
      return opts.pointers ?? [{ id: POINTER, organization_id: ORG, active_version_id: VERSION }];
    },
    async carregaContatoDaConversa() {
      opts.reg.contatoConsultado++;
      return opts.contato === undefined ? CONTACT : opts.contato;
    },
    async carregaCanalDaConversa() {
      return opts.canal ?? null;
    },
    async carregaNoDeGatilho() {
      if (opts.noDeGatilho === null) return null;
      return { id: opts.noDeGatilho ?? "t1", pedeAgente: opts.pedeAgente ?? true };
    },
    async insereEnrollment(input) {
      if (opts.stale) return { inserted: false, id: null, reason: "stale_origin" };
      if (opts.jaVivo) return { inserted: false, id: null };
      opts.reg.enrollments.push(input as unknown as Record<string, unknown>);
      return { inserted: true, id: ENROLLMENT };
    },
    async insereEventoDoEnrollment(event) {
      opts.reg.eventos.push({
        event_type: event.event_type,
        payload: event.payload,
        idempotency_key: event.idempotency_key,
      });
    },
    async carregaVivosDoCaso() {
      return opts.vivos ?? [];
    },
    async cancelaEnrollment(_org, id) {
      if (opts.cancelaFalha) return false;
      opts.reg.cancelados.push(id);
      return true;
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

const AGENT_PUBLISHED: EnabledFollowupAgent = { agentId: AGENT, pointerIds: [POINTER] };

function eventLocal(over: Partial<EventRow> = {}): EventRow {
  return {
    id: "e0000000-0000-4000-8000-000000000001",
    organization_id: ORG,
    event_type: EVENTO_CASO_ABERTO,
    entity_kind: "agent_case",
    entity_id: CASE,
    payload: {
      case_id: CASE,
      conversation_id: CONVERSATION,
      contact_id: CONTACT,
      source: "agent",
      status: "awaiting_human",
    },
    metadata: {},
    consumed_by: [],
    attempts: 0,
    created_at: NOW.toISOString(),
    ...over,
  };
}

function deps(db: GatilhoCasoDb, gate = fakeGate([AGENT_PUBLISHED])) {
  return { db, gateDb: gate, clock: () => NOW };
}

describe("case trigger — opening", () => {
  it("enrolls and records case/conversation provenance", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeCaso(deps(fakeDb({ reg })), eventLocal());

    expect(s.enrolled).toBe(1);
    expect(s.matched).toBe(true);

    expect(reg.enrollments[0]).toMatchObject({
      conversation_id: CONVERSATION,
      contact_id: CONTACT,
      agent_id: AGENT,
    });


    expect(reg.enrollments[0]).not.toHaveProperty("next_eval_at");

    expect(reg.eventos[0]?.event_type).toBe("enrolled_by_case_opened");
    expect(reg.eventos[0]?.payload).toMatchObject({ case_id: CASE, source: "agent" });
  });

  it("uses PAYLOAD contact without database lookup", async () => {
    const reg = record();
    await aplicaGatilhoDeCaso(deps(fakeDb({ reg })), eventLocal());
    expect(reg.contatoConsultado, "o payload do trigger já traz o contato").toBe(0);
  });

  it("missing payload contact falls back to database", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeCaso(
      deps(fakeDb({ reg })),
      eventLocal({ payload: { case_id: CASE, conversation_id: CONVERSATION } }),
    );
    expect(reg.contatoConsultado).toBe(1);
    expect(s.enrolled).toBe(1);
  });

  it("contactless conversations are COUNTED, not swallowed", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeCaso(
      deps(fakeDb({ reg, contato: null })),
      eventLocal({ payload: { case_id: CASE, conversation_id: CONVERSATION } }),
    );
    expect(s.sem_contato).toBe(1);
    expect(s.enrolled).toBe(0);
  });

  it("unpublished agents block with summarized rejection", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeCaso(deps(fakeDb({ reg }), fakeGate([])), eventLocal());
    expect(s.pointers_barrados_pelo_gate).toBe(1);
    expect(s.enrolled).toBe(0);
  });

  it("#3852: cases on number B pin B's published agent, not A's", async () => {
    const reg = record();
    const gate = fakeGate([
      { agentId: AGENT_OF_A, pointerIds: [POINTER], channelSessionIds: [NUMBER_A] },
      { agentId: AGENT_OF_B, pointerIds: [POINTER], channelSessionIds: [NUMBER_B] },
    ]);
    const s = await aplicaGatilhoDeCaso(deps(fakeDb({ reg, canal: NUMBER_B }), gate), eventLocal());
    expect(s.enrolled).toBe(1);

    expect(reg.enrollments[0]).toMatchObject({ agent_id: AGENT_OF_B, conversation_id: CONVERSATION });
  });

  it("#3852: unarmed-number conversations BLOCK instead of borrowing agents", async () => {
    const reg = record();
    const gate = fakeGate([{ agentId: AGENT_OF_A, pointerIds: [POINTER], channelSessionIds: [NUMBER_A] }]);
    const s = await aplicaGatilhoDeCaso(deps(fakeDb({ reg, canal: NUMBER_B }), gate), eventLocal());
    expect(s.pointers_barrados_pelo_gate).toBe(1);
    expect(reg.enrollments).toHaveLength(0);
  });

  it("channel-unaware adapters retain organization-based selection", async () => {
    const reg = record();
    const gate = fakeGate([{ agentId: AGENT, pointerIds: [POINTER] }]);
    const s = await aplicaGatilhoDeCaso(deps(fakeDb({ reg }), gate), eventLocal());
    expect(s.enrolled).toBe(1);
    expect(reg.enrollments[0]).toMatchObject({ agent_id: AGENT });
  });

  it("agentless fixed-text graphs enroll with null agent_id", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeCaso(
      deps(fakeDb({ reg, pedeAgente: false }), fakeGate([])),
      eventLocal(),
    );
    expect(s.enrolled).toBe(1);
    expect(s.pointers_barrados_pelo_gate).toBe(0);
    expect(reg.enrollments[0]).toMatchObject({ agent_id: null });
  });

  it("contacts already live elsewhere skip without error", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeCaso(deps(fakeDb({ reg, jaVivo: true })), eventLocal());
    expect(s.skipped_existing).toBe(1);
    expect(s.enrolled).toBe(0);
  });

  it("conversationless events return matched:false", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeCaso(deps(fakeDb({ reg })), eventLocal({ payload: { case_id: CASE } }));
    expect(s.matched).toBe(false);
    expect(s.enrolled).toBe(0);
  });
});

describe("case trigger — age cap", () => {
  it("over-age events are DISCARDED and counted expired", async () => {
    const reg = record();
    const old = new Date(NOW.getTime() - IDADE_MAXIMA_MS - 1_000).toISOString();
    const s = await aplicaGatilhoDeCaso(deps(fakeDb({ reg })), eventLocal({ created_at: old }));

    expect(s.vencidos, "descartar é decisão, e decisão aparece no resumo").toBe(1);
    expect(s.enrolled).toBe(0);
    expect(reg.enrollments).toHaveLength(0);
  });

  it("in-range events pass; age limit is enforced both ways", async () => {
    const reg = record();
    const almost = new Date(NOW.getTime() - IDADE_MAXIMA_MS + 60_000).toISOString();
    const s = await aplicaGatilhoDeCaso(deps(fakeDb({ reg })), eventLocal({ created_at: almost }));
    expect(s.enrolled).toBe(1);
    expect(s.vencidos).toBe(0);
  });

  it("absent created_at fails open on missing information", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeCaso(deps(fakeDb({ reg })), eventLocal({ created_at: undefined }));
    expect(s.enrolled).toBe(1);
    expect(s.vencidos).toBe(0);
  });
});

describe("case trigger — closing", () => {
  it("cancels case-origin enrollments and records why", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeCaso(
      deps(fakeDb({ reg, vivos: [{ id: ENROLLMENT, current_node_id: "n2" }] })),
      eventLocal({ event_type: EVENTO_CASO_FECHADO, payload: { case_id: CASE, conversation_id: CONVERSATION, status: "resolved" } }),
    );

    expect(s.cancelados).toBe(1);
    expect(reg.cancelados).toEqual([ENROLLMENT]);
    expect(reg.eventos[0]?.event_type).toBe("cancelled_by_case_closed");
    expect(reg.eventos[0]?.payload).toMatchObject({ status_do_caso: "resolved" });
  });

  it("no case-origin follow-up means nothing cancels", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeCaso(
      deps(fakeDb({ reg, vivos: [] })),
      eventLocal({ event_type: EVENTO_CASO_FECHADO, payload: { case_id: CASE, conversation_id: CONVERSATION } }),
    );
    expect(s.cancelados).toBe(0);
    expect(reg.eventos).toHaveLength(0);
  });

  it("losing engine races neither counts cancellations nor records events", async () => {
    const reg = record();
    const s = await aplicaGatilhoDeCaso(
      deps(fakeDb({ reg, vivos: [{ id: ENROLLMENT, current_node_id: null }], cancelaFalha: true })),
      eventLocal({ event_type: EVENTO_CASO_FECHADO, payload: { case_id: CASE, conversation_id: CONVERSATION } }),
    );
    expect(s.cancelados).toBe(0);
    expect(reg.eventos).toHaveLength(0);
  });

  it("age cap does NOT apply to closing", async () => {


    const reg = record();
    const oldLocal = new Date(NOW.getTime() - IDADE_MAXIMA_MS * 48).toISOString();
    const s = await aplicaGatilhoDeCaso(
      deps(fakeDb({ reg, vivos: [{ id: ENROLLMENT, current_node_id: "n2" }] })),
      eventLocal({
        event_type: EVENTO_CASO_FECHADO,
        created_at: oldLocal,
        payload: { case_id: CASE, conversation_id: CONVERSATION },
      }),
    );
    expect(s.cancelados).toBe(1);
    expect(s.vencidos).toBe(0);
  });
});


it("stale origins are not counted as existing enrollments", async () => {
  const reg = record();
  const result = await aplicaGatilhoDeCaso(deps(fakeDb({ reg, stale: true })), eventLocal());
  expect(result.skipped_stale_origin).toBe(1);
  expect(result.skipped_existing).toBe(0);
  expect(reg.enrollments).toEqual([]);
});
