import { describe, expect, it } from "vitest";

import { getRegisteredHandlers, type EventRow } from "@/lib/event-log/dispatcher";
import { ensureHandlersRegistered } from "@/lib/event-log/register-handlers";
import type { EnabledFollowupAgent, FollowupGateDb } from "@/lib/followup/agent-followup-gate";
import {
  EVENTO_DE_ETAPA,
  aplicaGatilhoDeEtapa,
  type GatilhoEtapaDb,
  type PointerDeEtapa,
} from "@/lib/followup/gatilho-etapa";
import {
  EVENTO_DE_SAIDA,
  MOTIVO_DA_SAIDA,
  aplicaSaidaDaEtapa,
  type InscricaoAlcancavel,
  type PointerDaSaida,
  type SaidaDaEtapaDb,
} from "@/lib/followup/saida-da-etapa";

const ORG = "11111111-1111-1111-1111-111111111111";
const POINTER = "22222222-2222-2222-2222-222222222222";
const OTHER_POINTER = "22222222-2222-2222-2222-2222222222aa";
const DEAL = "44444444-4444-4444-4444-444444444444";
const CONTACT = "55555555-5555-5555-5555-555555555555";
const STAGE_MARKED = "66666666-6666-6666-6666-666666666666";
const STAGE_NEUTRAL = "77777777-7777-7777-7777-777777777777";
const STAGE_LOSS = "88888888-8888-8888-8888-888888888888";
const VERSION = "99999999-9999-9999-9999-999999999999";
const ENROLLMENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ENROLLMENT_2 = "aaaaaaaa-aaaa-4aaa-8aaa-bbbbbbbbbbbb";

const CLOCK = () => new Date("2026-10-28T15:00:00.000Z");

function event(over: Partial<EventRow> = {}): EventRow {
  return {
    id: "e0000000-0000-4000-8000-000000000001",
    organization_id: ORG,
    event_type: EVENTO_DE_ETAPA,
    entity_kind: "crm_lead",
    entity_id: DEAL,
    payload: { from_stage_id: STAGE_MARKED, to_stage_id: STAGE_NEUTRAL },
    metadata: {},
    consumed_by: [],
    attempts: 0,
    ...over,
  };
}

// ───────────────────────────── ENTRY half ─────────────────────────────────

interface RegEntry {
  contatoConsultado: number;
  enrollments: unknown[];
  eventos: string[];
}

function fakeEntry(opts: {
  pointers?: PointerDeEtapa[];
  jaVivo?: boolean;
  reg: RegEntry;
}): GatilhoEtapaDb {
  return {
    async carregaPointersDeEtapa() {
      return opts.pointers ?? [];
    },
    async carregaContatoDoNegocio() {
      opts.reg.contatoConsultado += 1;
      return CONTACT;
    },
    async carregaNoDeGatilho() {
      return { id: "t1", pedeAgente: false };
    },
    async insereEnrollment(input) {
      if (opts.jaVivo) return { inserted: false, id: null };
      opts.reg.enrollments.push(input);
      return { inserted: true, id: ENROLLMENT };
    },
    async insereEventoDoEnrollment(e) {
      opts.reg.eventos.push(e.event_type);
    },
  };
}

function fakeGate(): FollowupGateDb {
  const empty: EnabledFollowupAgent[] = [];
  return {
    async loadEnabledPublishedFollowupAgents() {
      return empty;
    },
  };
}

const pointerEntry: PointerDeEtapa = {
  id: POINTER,
  organization_id: ORG,
  active_version_id: VERSION,
  stage_id: STAGE_MARKED,
};

async function entry(opts: { pointers?: PointerDeEtapa[]; jaVivo?: boolean; over?: Partial<EventRow> }) {
  const reg: RegEntry = { contatoConsultado: 0, enrollments: [], eventos: [] };
  const summary = await aplicaGatilhoDeEtapa(
    { db: fakeEntry({ pointers: opts.pointers, jaVivo: opts.jaVivo, reg }), gateDb: fakeGate(), clock: CLOCK },

    event({ payload: { from_stage_id: STAGE_NEUTRAL, to_stage_id: STAGE_MARKED }, ...opts.over }),
  );
  return { summary, reg };
}



interface RegOutput {
  pointersPorEtapa: Array<{ org: string; etapa: string }>;
  contatoConsultado: number;
  contatoPassado: string[];
  inscricoesPassadas: string[][];
  canceladas: Array<{ id: string; patch: Record<string, unknown> }>;
  eventos: Array<{ event_type: string; payload: Record<string, unknown>; idempotency_key: string }>;
}

function recordOutput(): RegOutput {
  return {
    pointersPorEtapa: [],
    contatoConsultado: 0,
    contatoPassado: [],
    inscricoesPassadas: [],
    canceladas: [],
    eventos: [],
  };
}

function fakeOutput(opts: {
  pointers?: PointerDaSaida[];
  inscricoes?: InscricaoAlcancavel[];
  contato?: string | null;
  jaInserido?: boolean;
  cancelamentoConcorrente?: boolean;
  reg: RegOutput;
}): SaidaDaEtapaDb {
  return {
    async carregaPointersDaEtapa(org, stage) {
      opts.reg.pointersPorEtapa.push({ org, etapa: stage });
      return opts.pointers ?? [];
    },
    async carregaContatoDoNegocio(org, lead) {
      opts.reg.contatoConsultado += 1;
      opts.reg.contatoPassado.push(`${org}/${lead}`);
      return opts.contato === undefined ? CONTACT : opts.contato;
    },
    async carregaInscricoesVivas(org, contact, pointerIds) {
      opts.reg.inscricoesPassadas.push([...pointerIds]);
      return (opts.inscricoes ?? []).filter((i) => pointerIds.includes(i.pointer_id));
    },
    async insereEventoDoEnrollment(e) {
      if (opts.jaInserido) return { inserted: false };
      opts.reg.eventos.push({
        event_type: e.event_type,
        payload: e.payload,
        idempotency_key: e.idempotency_key,
      });
      return { inserted: true };
    },
    async cancelaInscricao(id, orgLocal, patch) {
      if (opts.cancelamentoConcorrente) return false;
      opts.reg.canceladas.push({ id, patch: patch as Record<string, unknown> });
      return true;
    },
  };
}

const pointerOfOutput: PointerDaSaida = { id: POINTER, stage_id: STAGE_MARKED };

function registration(over: Partial<InscricaoAlcancavel> = {}): InscricaoAlcancavel {
  return { id: ENROLLMENT, pointer_id: POINTER, status: "active", current_node_id: "w1", ...over };
}

async function output(opts: {
  pointers?: PointerDaSaida[];
  inscricoes?: InscricaoAlcancavel[];
  contato?: string | null;
  jaInserido?: boolean;
  cancelamentoConcorrente?: boolean;
  over?: Partial<EventRow>;
}) {
  const reg = recordOutput();
  const summary = await aplicaSaidaDaEtapa(
    {
      db: fakeOutput({
        pointers: opts.pointers ?? [pointerOfOutput],
        inscricoes: opts.inscricoes ?? [registration()],
        contato: opts.contato,
        jaInserido: opts.jaInserido,
        cancelamentoConcorrente: opts.cancelamentoConcorrente,
        reg,
      }),
      clock: CLOCK,
    },
    event(opts.over),
  );
  return { summary, reg };
}



describe("follow-up by stage — INPUT: moving to the marked stage schedules the touch", () => {
  it("⭐ move to the marked step schedule exactly 1 tap", async () => {
    const { summary, reg } = await entry({ pointers: [pointerEntry] });
    expect(summary.enrolled).toBe(1);
    expect(reg.enrollments).toHaveLength(1);
    expect(reg.enrollments[0]).toMatchObject({ pointer_id: POINTER, contact_id: CONTACT });
    expect(reg.eventos).toEqual(["enrolled_by_stage_change"]);
  });

  it("step NOT marked does not schedule anything — nor does it consult the business (control)", async () => {
    const { summary, reg } = await entry({ pointers: [] });
    expect(summary.matched).toBe(true);
    expect(summary.enrolled).toBe(0);
    expect(reg.enrollments).toHaveLength(0);

    expect(reg.contatoConsultado).toBe(0);
  });

  it("⭐ organization without configured follow-up does not change behavior (control)", async () => {
    const { summary, reg } = await entry({});
    expect(summary).toMatchObject({ matched: true, pointers_armados: 0, enrolled: 0 });
    expect(reg.contatoConsultado).toBe(0);
    expect(reg.enrollments).toHaveLength(0);
  });

  it("⭐ returning to the step twice does not double the touch (idempotence)", async () => {
    const { summary, reg } = await entry({ pointers: [pointerEntry], jaVivo: true });
    expect(summary.enrolled).toBe(0);
    expect(summary.skipped_existing).toBe(1);
    expect(reg.enrollments).toHaveLength(0);
    expect(reg.eventos).toHaveLength(0);
  });
});

describe("follow-up by step — EXIT: leaving the step cancels the pending ring", () => {
  it("⭐ leaving step cancels pending tap", async () => {
    const { summary, reg } = await output({});
    expect(summary.matched).toBe(true);
    expect(summary.canceladas).toBe(1);
    expect(reg.canceladas).toHaveLength(1);
    expect(reg.canceladas[0]).toMatchObject({
      id: ENROLLMENT,
      patch: {
        status: "cancelled",
        cancel_reason: MOTIVO_DA_SAIDA,
        next_eval_at: null,
        claimed_until: null,
        completed_at: "2026-10-28T15:00:00.000Z",
      },
    });
  });

  it("also cancels the wait for a response (`waiting_reply`)", async () => {
    const { summary, reg } = await output({ inscricoes: [registration({ status: "waiting_reply" })] });
    expect(summary.canceladas).toBe(1);
    expect(reg.canceladas).toHaveLength(1);
  });

  it("also cancels the long sleeping wait (`dormente`)", async () => {
    const { summary, reg } = await output({ inscricoes: [registration({ status: "dormente" })] });
    expect(summary.canceladas).toBe(1);
    expect(reg.canceladas).toHaveLength(1);
  });

  it("moving to LOSS step cancels the same: the touch from the original step dies", async () => {
    const { summary } = await output({ over: { payload: { from_stage_id: STAGE_MARKED, to_stage_id: STAGE_LOSS } } });
    expect(summary.canceladas).toBe(1);
  });

  it("the provenance `cancelled_by_stage_change` holds the business and the two stages", async () => {
    const { reg } = await output({});
    expect(reg.eventos).toHaveLength(1);
    expect(reg.eventos[0]).toMatchObject({
      event_type: EVENTO_DE_SAIDA,
      idempotency_key: `saida-da-etapa:e0000000-0000-4000-8000-000000000001:${ENROLLMENT}`,
      payload: {
        lead_id: DEAL,
        from_stage_id: STAGE_MARKED,
        to_stage_id: STAGE_NEUTRAL,
        pointer_id: POINTER,
      },
    });
  });

  it("⭐ the flow itself moving the card DOES NOT cancel itself", async () => {


    const { summary, reg } = await output({
      over: { metadata: { actor_type: "webhook_source", actor_id: `followup:${ENROLLMENT}` } },
    });
    expect(summary.matched).toBe(true);
    expect(summary.inscricoes_encontradas).toBe(1);
    expect(summary.proprio_ator).toBe(1);
    expect(summary.canceladas).toBe(0);
    expect(reg.canceladas).toHaveLength(0);

    expect(reg.eventos).toHaveLength(0);
  });

  it("the actor saves only the OWN inscription — the other stream of the same contact drops", async () => {
    const { summary, reg } = await output({
      pointers: [pointerOfOutput, { id: OTHER_POINTER, stage_id: STAGE_MARKED }],
      inscricoes: [registration(), registration({ id: ENROLLMENT_2, pointer_id: OTHER_POINTER })],
      over: { metadata: { actor_type: "webhook_source", actor_id: `followup:${ENROLLMENT}` } },
    });
    expect(summary.proprio_ator).toBe(1);
    expect(summary.canceladas).toBe(1);
    expect(reg.canceladas).toHaveLength(1);
    expect(reg.canceladas[0]).toMatchObject({ id: ENROLLMENT_2 });
  });

  it("hand that is not the flow (human actor or without metadata) cancels normally", async () => {
    const withoutActor = await output({ over: { metadata: { actor_type: "user" } } });
    expect(withoutActor.summary.canceladas).toBe(1);
    expect(withoutActor.summary.proprio_ator).toBe(0);

    const human = await output({ over: { metadata: { actor_type: "user", actor_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" } } });
    expect(human.summary.canceladas).toBe(1);
    expect(human.summary.proprio_ator).toBe(0);
  });

  it("only consult the registrations of armed flows AT the origin stage", async () => {
    const { reg } = await output({ inscricoes: [registration()] });

    expect(reg.inscricoesPassadas).toEqual([[POINTER]]);

    expect(reg.pointersPorEtapa).toEqual([{ org: ORG, etapa: STAGE_MARKED }]);
  });

  it("⭐ re-drain of the same event does not cancel twice (idempotence)", async () => {
    const { summary, reg } = await output({ jaInserido: true });
    expect(summary.canceladas).toBe(0);
    expect(reg.canceladas).toHaveLength(0);
  });

  it("concurrent cancellation (opt-out arrived first) is not overwritten nor counted as canceled", async () => {
    const { summary, reg } = await output({ cancelamentoConcorrente: true });
    expect(summary.canceladas).toBe(0);
    expect(summary.ja_encerradas).toBe(1);
    expect(reg.canceladas).toHaveLength(0);
  });

  it("contactless business has no one to cancel - and this is told, not silent", async () => {
    const { summary } = await output({ contato: null, inscricoes: [] });
    expect(summary.sem_contato).toBe(1);
    expect(summary.canceladas).toBe(0);
  });
});

describe("follow-up by stage — EXIT: when NOTHING should happen (controls)", () => {
  it("⭐ source step NOT marked does not cancel anything — nor does it consult the business (control)", async () => {
    const { summary, reg } = await output({ pointers: [], inscricoes: [] });
    expect(summary.matched).toBe(true);
    expect(summary.pointers_armados).toBe(0);
    expect(reg.contatoConsultado).toBe(0);
    expect(reg.canceladas).toHaveLength(0);
    expect(reg.eventos).toHaveLength(0);
  });

  it("⭐ organization without configured follow-up: no consultation with the bank (control)", async () => {
    const { summary, reg } = await output({ pointers: [], inscricoes: [] });
    expect(summary).toMatchObject({ pointers_armados: 0, canceladas: 0, inscricoes_encontradas: 0 });
    expect(reg.inscricoesPassadas).toHaveLength(0);
    expect(reg.canceladas).toHaveLength(0);
  });

  it("business BEING BORN at the stage (without `from_stage_id`) is not a way out — nothing happens", async () => {
    const { summary, reg } = await output({ over: { payload: { to_stage_id: STAGE_MARKED } } });
    expect(summary.matched).toBe(false);
    expect(reg.pointersPorEtapa).toHaveLength(0);
    expect(reg.canceladas).toHaveLength(0);
  });

  it("reorder stamp (from === to) is not output — nothing happens", async () => {
    const { summary, reg } = await output({ over: { payload: { from_stage_id: STAGE_MARKED, to_stage_id: STAGE_MARKED } } });
    expect(summary.matched).toBe(false);
    expect(reg.pointersPorEtapa).toHaveLength(0);
  });

  it("event of another type is not recognized", async () => {
    const { summary, reg } = await output({ over: { event_type: "lead.created" } });
    expect(summary.matched).toBe(false);
    expect(reg.pointersPorEtapa).toHaveLength(0);
  });

  it("⭐ pause requested by a PERSON is not undone by a card drag (control)", async () => {
    const { summary, reg } = await output({ inscricoes: [registration({ status: "paused_manual" })] });
    expect(summary.inscricoes_encontradas).toBe(1);
    expect(summary.canceladas).toBe(0);
    expect(reg.canceladas).toHaveLength(0);
    expect(reg.eventos).toHaveLength(0);
  });

  it("handoff service (human pause) is also not canceled by the card", async () => {
    const { summary, reg } = await output({ inscricoes: [registration({ status: "paused_handoff" })] });
    expect(summary.canceladas).toBe(0);
    expect(reg.canceladas).toHaveLength(0);
  });

  it("two flows armed in the same stage: both rings fall", async () => {
    const { summary } = await output({
      pointers: [pointerOfOutput, { id: OTHER_POINTER, stage_id: STAGE_MARKED }],
      inscricoes: [registration(), registration({ id: ENROLLMENT_2, pointer_id: OTHER_POINTER })],
    });
    expect(summary.inscricoes_encontradas).toBe(2);
    expect(summary.canceladas).toBe(2);
  });
});

describe("follow-up by stage — the entire cycle: in, out, and the touch doesn’t go out", () => {
  it("⭐ enters (weapon 1) → returns to neutral stage (cancels 1) → the queue has no live touch", async () => {
    const armed = await entry({ pointers: [pointerEntry] });
    expect(armed.summary.enrolled).toBe(1);

    const desarmou = await output({});
    expect(desarmou.summary.canceladas).toBe(1);
    expect(desarmou.reg.canceladas[0]).toMatchObject({ id: ENROLLMENT, patch: { status: "cancelled" } });
  });
});

describe("follow-up by stage — armed stage → armed stage: the flow of the new stage takes over", () => {
  const STAGE_DESTINATION = STAGE_NEUTRAL;
  const POINTER_DESTINATION = OTHER_POINTER;
  const VIVOS_IN_INDEX = ["active", "waiting_reply", "paused_handoff", "paused_manual"];

  function orderDoRecord(): Array<"gatilho" | "saida"> {
    ensureHandlersRegistered();
    return getRegisteredHandlers()
      .filter((h) => h.events.includes(EVENTO_DE_ETAPA))
      .map((h) => h.key)
      .filter((k) => k.startsWith("followup-gatilho-etapa") || k.startsWith("followup-saida-da-etapa"))
      .map((k) => (k.startsWith("followup-saida-da-etapa") ? "saida" : "gatilho"));
  }

  it("the output is registered before the step trigger", () => {
    expect(orderDoRecord()).toEqual(["saida", "gatilho"]);
  });

  it("⭐ card goes from stage with flow A to stage with flow B: B becomes armed", async () => {
    const enrollments: Array<{ id: string; pointer_id: string; status: string }> = [
      { id: ENROLLMENT, pointer_id: POINTER, status: "active" },
    ];
    const ev = event({ payload: { from_stage_id: STAGE_MARKED, to_stage_id: STAGE_DESTINATION } });

    const dbEntry: GatilhoEtapaDb = {
      async carregaPointersDeEtapa() {
        return [pointerEntry, { ...pointerEntry, id: POINTER_DESTINATION, stage_id: STAGE_DESTINATION }];
      },
      async carregaContatoDoNegocio() {
        return CONTACT;
      },
      async carregaNoDeGatilho() {
        return { id: "t1", pedeAgente: false };
      },
      async insereEnrollment(input) {
        if (enrollments.some((i) => VIVOS_IN_INDEX.includes(i.status))) return { inserted: false, id: null };
        enrollments.push({ id: ENROLLMENT_2, pointer_id: input.pointer_id, status: "active" });
        return { inserted: true, id: ENROLLMENT_2 };
      },
      async insereEventoDoEnrollment() {},
    };
    const dbOutput: SaidaDaEtapaDb = {
      async carregaPointersDaEtapa(orgLocal, stage) {
        return stage === STAGE_MARKED ? [pointerOfOutput] : [];
      },
      async carregaContatoDoNegocio() {
        return CONTACT;
      },
      async carregaInscricoesVivas(orgLocal, contactLocal, pointerIds) {
        return enrollments
          .filter((i) => pointerIds.includes(i.pointer_id) && i.status === "active")
          .map((i) => registration({ id: i.id, pointer_id: i.pointer_id }));
      },
      async insereEventoDoEnrollment() {
        return { inserted: true };
      },
      async cancelaInscricao(id) {
        const target = enrollments.find((i) => i.id === id);
        if (!target) return false;
        target.status = "cancelled";
        return true;
      },
    };

    const order = orderDoRecord();
    expect(order).toHaveLength(2);
    for (const step of order) {
      if (step === "saida") await aplicaSaidaDaEtapa({ db: dbOutput, clock: CLOCK }, ev);
      else await aplicaGatilhoDeEtapa({ db: dbEntry, gateDb: fakeGate(), clock: CLOCK }, ev);
    }

    const vivos = enrollments.filter((i) => VIVOS_IN_INDEX.includes(i.status)).map((i) => i.pointer_id);
    expect(vivos).toEqual([POINTER_DESTINATION]);
  });
});
