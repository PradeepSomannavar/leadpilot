import { describe, expect, it } from "vitest";

import {
  PRAZO_MAX_MINUTOS_DEVOLUCAO,
  avaliarDevolucao,
  lerPrazoDeDevolucaoMinutos,
  selecionarVencidas,
  ultimoSinalHumanoMs,
  type ConversaEmHandoff,
} from "@/lib/escalacao/devolucao-automatica";

const ORG = "22222222-2222-4222-8222-222222222222";
const SESSION = "33333333-3333-4333-8333-333333333333";
const NOW = Date.parse("2026-09-17T15:00:00Z");
const min = (n: number) => new Date(NOW - n * 60_000).toISOString();

function conversation(overwrites: Partial<ConversaEmHandoff> = {}): ConversaEmHandoff {
  return {
    id: "44444444-4444-4444-8444-444444444444",
    organization_id: ORG,
    channel_session_id: SESSION,
    status: "pending",
    assignee_kind: "user",
    assigned_to_user_id: null,
    assigned_at: null,
    bot_silenced_until: "infinity",
    last_handoff_at: min(90),
    last_outbound_at: null,
    status_changed_at: min(90),
    metadata: {},
    ...overwrites,
  };
}

const selection = (deadline = 60) => ({
  prazoPorOrg: new Map([[ORG, deadline]]),
  sessoesComAgente: new Map([[ORG, new Set([SESSION])]]),
  agoraMs: NOW,
});

describe("lerPrazoDeDevolucaoMinutos — o knob no jsonb", () => {
  it("missing, null, out of range or of wrong type is 'never'", () => {
    expect(lerPrazoDeDevolucaoMinutos(null)).toBeNull();
    expect(lerPrazoDeDevolucaoMinutos({})).toBeNull();
    expect(lerPrazoDeDevolucaoMinutos({ routing: {} })).toBeNull();
    expect(lerPrazoDeDevolucaoMinutos({ routing: { handoff_return_after_minutes: null } })).toBeNull();
    expect(lerPrazoDeDevolucaoMinutos({ routing: { handoff_return_after_minutes: "60" } })).toBeNull();
    expect(lerPrazoDeDevolucaoMinutos({ routing: { handoff_return_after_minutes: 2 } })).toBeNull();
    expect(lerPrazoDeDevolucaoMinutos({ routing: { handoff_return_after_minutes: 100_000 } })).toBeNull();
  });

  it("within range returns the integer", () => {
    expect(lerPrazoDeDevolucaoMinutos({ routing: { handoff_return_after_minutes: 60 } })).toBe(60);
    expect(lerPrazoDeDevolucaoMinutos({ routing: { handoff_return_after_minutes: 5 } })).toBe(5);
    expect(lerPrazoDeDevolucaoMinutos({ routing: { handoff_return_after_minutes: 1440 } })).toBe(1440);
  });

  it("accepts long terms, up to 30 days — and still refuses above the ceiling", () => {
    expect(lerPrazoDeDevolucaoMinutos({ routing: { handoff_return_after_minutes: 5000 } })).toBe(5000);
    expect(
      lerPrazoDeDevolucaoMinutos({
        routing: { handoff_return_after_minutes: PRAZO_MAX_MINUTOS_DEVOLUCAO },
      }),
    ).toBe(PRAZO_MAX_MINUTOS_DEVOLUCAO);
    expect(
      lerPrazoDeDevolucaoMinutos({
        routing: { handoff_return_after_minutes: PRAZO_MAX_MINUTOS_DEVOLUCAO + 1 },
      }),
    ).toBeNull();
  });
});

describe("ultimoSinalHumanoMs — where the clock counts from", () => {
  it("is the BIGGEST between passing, taking over and last exit", () => {
    const c = conversation({ last_handoff_at: min(90), assigned_at: min(80), last_outbound_at: min(10) });
    expect(ultimoSinalHumanoMs(c)).toBe(NOW - 10 * 60_000);
  });

  it("without any stamp falls into status_changed_at; Without this one too, it's null", () => {
    expect(
      ultimoSinalHumanoMs(conversation({ last_handoff_at: null, status_changed_at: min(70) })),
    ).toBe(NOW - 70 * 60_000);
    expect(
      ultimoSinalHumanoMs(conversation({ last_handoff_at: null, status_changed_at: null })),
    ).toBeNull();
  });
});

describe("evaluateReturn — who wins", () => {
  it("formal handoff stopped longer than the deadline: return it, and say the deadline", () => {
    expect(avaliarDevolucao(conversation({ last_handoff_at: min(61) }), selection(60))).toEqual({
      devolver: true,
      minutos: 60,
    });
  });

  it("within the deadline: no refund — even in the exact minute before", () => {
    expect(avaliarDevolucao(conversation({ last_handoff_at: min(59) }), selection(60))).toEqual({
      devolver: false,
      motivo: "dentro_do_prazo",
    });
  });

  it("the person replied a while ago: the clock resets, even with the old ticket", () => {
    const c = conversation({ last_handoff_at: min(200), last_outbound_at: min(15) });
    expect(avaliarDevolucao(c, selection(60))).toEqual({ devolver: false, motivo: "dentro_do_prazo" });
  });

  it("organization without deadline: never (IA-06 always)", () => {
    const sel = { ...selection(60), prazoPorOrg: new Map<string, number>() };
    expect(avaliarDevolucao(conversation({ last_handoff_at: min(500) }), sel)).toEqual({
      devolver: false,
      motivo: "sem_prazo",
    });
  });

  it("pause via cell phone (finite silence, without owner) is not a durable handoff: it is left out", () => {
    const c = conversation({
      assignee_kind: null,
      assigned_to_user_id: null,
      bot_silenced_until: min(-30),
      last_handoff_at: min(90),
    });
    expect(avaliarDevolucao(c, selection(60))).toEqual({
      devolver: false,
      motivo: "nao_esta_com_humano",
    });
  });

  it("assigned human owner counts as durable even without 'infinity'", () => {
    const c = conversation({
      assignee_kind: "user",
      assigned_to_user_id: "11111111-1111-4111-8111-111111111111",
      assigned_at: min(75),
      bot_silenced_until: null,
      last_handoff_at: null,
    });
    expect(avaliarDevolucao(c, selection(60))).toEqual({ devolver: true, minutos: 60 });
  });

  it("Ended conversation is not returned", () => {
    expect(avaliarDevolucao(conversation({ status: "closed", last_handoff_at: min(500) }), selection(60))).toEqual({
      devolver: false,
      motivo: "status_nao_devolvivel",
    });
  });

  it("session without published agent: does not return it to anyone", () => {
    const sel = { ...selection(60), sessoesComAgente: new Map<string, Set<string>>() };
    expect(avaliarDevolucao(conversation({ last_handoff_at: min(500) }), sel)).toEqual({
      devolver: false,
      motivo: "sessao_sem_agente",
    });
  });

  it("without any watch: do not return blindly", () => {
    const c = conversation({ last_handoff_at: null, status_changed_at: null });
    expect(avaliarDevolucao(c, selection(60))).toEqual({ devolver: false, motivo: "sem_relogio" });
  });
});

describe("select Expired — the batch", () => {
  it("returns only those due, each with the organization's own deadline", () => {
    const OTHER = "55555555-5555-4555-8555-555555555555";
    const OTHER_SESSION = "66666666-6666-4666-8666-666666666666";
    const sel = {
      prazoPorOrg: new Map([
        [ORG, 60],
        [OTHER, 15],
      ]),
      sessoesComAgente: new Map([
        [ORG, new Set([SESSION])],
        [OTHER, new Set([OTHER_SESSION])],
      ]),
      agoraMs: NOW,
    };
    const batch = [
      conversation({ id: "a", last_handoff_at: min(61) }),
      conversation({ id: "b", last_handoff_at: min(30) }),
      conversation({
        id: "c",
        organization_id: OTHER,
        channel_session_id: OTHER_SESSION,
        last_handoff_at: min(30),
      }),
    ];
    expect(selecionarVencidas(batch, sel).map((v) => [v.conversa.id, v.minutos])).toEqual([
      ["a", 60],
      ["c", 15],
    ]);
  });
});
