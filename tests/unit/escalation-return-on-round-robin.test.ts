import { describe, expect, it } from "vitest";

import {
  assessRoundRobinDelivery,
  ROUND_ROBIN_RETURN_KEY,
  countRoundRobinReturns,
  filterOutExcludedCandidates,
  hasHumanReplySinceDelivery,
  RECENT_DELIVERY_WINDOW_MINUTES,
  EXCLUSION_WINDOW_MINUTES,
  readRoundRobinReturnMarkers,
  readRoundRobinReturnMinutes,
  MAX_ROUND_ROBIN_RETURNS,
  personExcludedFromRoundRobin,
  recordRoundRobinReturn,
  selectRoundRobinCandidates,
  type ConversationDeliveredToRoundRobin,
} from "@/lib/escalation/return-on-round-robin";

const ORG = "22222222-2222-4222-8222-222222222222";
const PERSON = "11111111-1111-4111-8111-111111111111";
const PERSON_B = "99999999-9999-4999-8999-999999999999";
const NOW = Date.parse("2026-10-16T15:00:00Z");
const min = (n: number) => new Date(NOW - n * 60_000).toISOString();

function conversation(overwrites: Partial<ConversationDeliveredToRoundRobin> = {}): ConversationDeliveredToRoundRobin {
  return {
    id: "44444444-4444-4444-8444-444444444444",
    organization_id: ORG,
    status: "claimed",
    assigned_to_user_id: PERSON,
    metadata: {},
    ultimoEventoMotivo: "routing",
    entregueEm: min(90),
    ...overwrites,
  };
}

const selection = (deadline: number | null = 60) => ({
  prazoPorOrg: new Map(deadline === null ? [] : [[ORG, deadline]]),
  agoraMs: NOW,
});

describe("lerPrazoDeDevolucaoAoRodizioMinutos — o knob no jsonb", () => {
  it("missing, null, out of range or of wrong type is 'never'", () => {
    expect(readRoundRobinReturnMinutes(null)).toBeNull();
    expect(readRoundRobinReturnMinutes({})).toBeNull();
    expect(readRoundRobinReturnMinutes({ routing: {} })).toBeNull();
    expect(readRoundRobinReturnMinutes({ routing: { unanswered_return_minutes: null } })).toBeNull();
    expect(readRoundRobinReturnMinutes({ routing: { unanswered_return_minutes: "60" } })).toBeNull();
    expect(readRoundRobinReturnMinutes({ routing: { unanswered_return_minutes: 2 } })).toBeNull();
    expect(readRoundRobinReturnMinutes({ routing: { unanswered_return_minutes: 100_000 } })).toBeNull();
  });

  it("within range returns the integer — the SAME range as the return to agent", () => {
    expect(readRoundRobinReturnMinutes({ routing: { unanswered_return_minutes: 5 } })).toBe(5);
    expect(readRoundRobinReturnMinutes({ routing: { unanswered_return_minutes: 60 } })).toBe(60);
    expect(readRoundRobinReturnMinutes({ routing: { unanswered_return_minutes: 1440 } })).toBe(1440);
  });

  it("not to be confused with the sister knob, in the same routing object", () => {
    const settings = { routing: { handoff_return_after_minutes: 30 } };
    expect(readRoundRobinReturnMinutes(settings)).toBeNull();
  });
});

describe("reviewEntregaAoRodizio — who wins, and why", () => {
  it("delivered by rotation longer than the deadline, without changed owner: candidate", () => {
    expect(assessRoundRobinDelivery(conversation({ entregueEm: min(61) }), selection(60))).toEqual({
      candidata: true,
      minutos: 60,
      entregueEm: min(61),
    });
  });

  it("rule OFF (null deadline): nothing changes — no candidate", () => {
    expect(assessRoundRobinDelivery(conversation({ entregueEm: min(500) }), selection(null))).toEqual({
      candidata: false,
      motivo: "sem_prazo",
    });
  });

  it("within the deadline: no refund — even in the exact minute before", () => {
    expect(assessRoundRobinDelivery(conversation({ entregueEm: min(59) }), selection(60))).toEqual({
      candidata: false,
      motivo: "dentro_do_prazo",
    });
  });

  it("the LAST attribution event did not come from the rotation: it is left out", () => {
    for (const reason of ["claim", "transfer", "release", null]) {
      expect(assessRoundRobinDelivery(conversation({ ultimoEventoMotivo: reason }), selection(60))).toEqual({
        candidata: false,
        motivo: "ultimo_evento_nao_e_rodizio",
      });
    }
  });

  it("Without an owner, there is no delivery to undo: the return has already taken place", () => {
    expect(assessRoundRobinDelivery(conversation({ assigned_to_user_id: null }), selection(60))).toEqual({
      candidata: false,
      motivo: "sem_dono",
    });
  });

  it("closed conversation is not returned", () => {
    expect(assessRoundRobinDelivery(conversation({ status: "closed" }), selection(60))).toEqual({
      candidata: false,
      motivo: "status_nao_devolvivel",
    });
  });

  it("two returns already made: the conversation stops the cycle", () => {
    const metadata = recordRoundRobinReturn(
      recordRoundRobinReturn({}, PERSON, NOW - 120 * 60_000),
      PERSON_B,
      NOW - 60 * 60_000,
    );
    expect(countRoundRobinReturns(metadata)).toBe(MAX_ROUND_ROBIN_RETURNS);
    expect(assessRoundRobinDelivery(conversation({ metadata }), selection(60))).toEqual({
      candidata: false,
      motivo: "ciclos_esgotados",
    });
  });

  it("without a delivery clock: does not return blindly", () => {
    expect(assessRoundRobinDelivery(conversation({ entregueEm: null }), selection(60))).toEqual({
      candidata: false,
      motivo: "sem_entrega",
    });
  });

  it("only delivery from the last 3 hours comes in: old stock is out due to 'old_delivery'", () => {

    expect(assessRoundRobinDelivery(conversation({ entregueEm: min(179) }), selection(60))).toEqual({
      candidata: true,
      minutos: 60,
      entregueEm: min(179),
    });

    expect(assessRoundRobinDelivery(conversation({ entregueEm: min(180) }), selection(60))).toMatchObject({
      candidata: true,
    });

    expect(assessRoundRobinDelivery(conversation({ entregueEm: min(181) }), selection(60))).toEqual({
      candidata: false,
      motivo: "entrega_antiga",
    });

    expect(assessRoundRobinDelivery(conversation({ entregueEm: min(60 * 24 * 30) }), selection(60))).toEqual({
      candidata: false,
      motivo: "entrega_antiga",
    });
  });

  it("deadline over 3 hours never triggers — when it expires, the delivery is already old stock", () => {


    expect(assessRoundRobinDelivery(conversation({ entregueEm: min(120) }), selection(240))).toEqual({
      candidata: false,
      motivo: "dentro_do_prazo",
    });
    expect(assessRoundRobinDelivery(conversation({ entregueEm: min(241) }), selection(240))).toEqual({
      candidata: false,
      motivo: "entrega_antiga",
    });

    const idades = Array.from({ length: 61 }, (_, i) => i * 5);
    for (const age of idades) {
      const r = assessRoundRobinDelivery(conversation({ entregueEm: min(age) }), selection(240));
      expect(r).toMatchObject({ candidata: false });
    }
  });

  it("the lock is the SAME as the constant: 3 hours", () => {
    expect(RECENT_DELIVERY_WINDOW_MINUTES).toBe(180);
  });
});

describe("there wasHumanResponseAfterDelivery — half of the messages", () => {
  it("message BEFORE delivery does not count: the conversation is returned", () => {
    expect(hasHumanReplySinceDelivery(min(90), min(120))).toBe(false);
    expect(hasHumanReplySinceDelivery(min(90), null)).toBe(false);
  });

  it("any human message AFTER delivery cancels the return", () => {
    expect(hasHumanReplySinceDelivery(min(90), min(10))).toBe(true);
  });

  it("illegible stamp means 'replied': the conversation stays with the person", () => {
    expect(hasHumanReplySinceDelivery("não é data", min(10))).toBe(true);
  });
});

describe("the 24-hour exclusion — the rotation respects it, and that's what makes it serve", () => {
  it("the person returned leaves the list of rotation candidates", () => {
    const metadata = recordRoundRobinReturn({}, PERSON, NOW);
    const candidates = [{ userId: PERSON }, { userId: PERSON_B }];
    expect(filterOutExcludedCandidates(candidates, metadata, NOW).map((c) => c.userId)).toEqual([PERSON_B]);
    expect(personExcludedFromRoundRobin(metadata, PERSON, NOW)).toBe(true);
    expect(personExcludedFromRoundRobin(metadata, PERSON_B, NOW)).toBe(false);
  });

  it("the window is 24 hours: before it the person remains away, then returns", () => {
    const metadata = recordRoundRobinReturn({}, PERSON, NOW);
    const untilMs = NOW + EXCLUSION_WINDOW_MINUTES * 60_000;
    expect(personExcludedFromRoundRobin(metadata, PERSON, untilMs - 1)).toBe(true);
    expect(personExcludedFromRoundRobin(metadata, PERSON, untilMs + 1)).toBe(false);
    expect(filterOutExcludedCandidates([{ userId: PERSON }], metadata, untilMs + 1)).toHaveLength(1);
  });

  it("without a brand, or with junk metadata, no one is excluded — the rotation remains the same", () => {
    const candidates = [{ userId: PERSON }, { userId: PERSON_B }];
    for (const metadata of [null, undefined, {}, "texto", 42, [], { outro: true }]) {
      expect(filterOutExcludedCandidates(candidates, metadata, NOW)).toHaveLength(2);
    }
  });

  it("Malformed deletion or deletion without a legible deadline does not exclude anyone", () => {
    const metadata = {
      [ROUND_ROBIN_RETURN_KEY]: {
        devolucoes: 1,
        exclusoes: [{ user_id: PERSON }, { ate: min(-30) }, null, "x", { user_id: 42, ate: min(-10) }],
      },
    };
    expect(personExcludedFromRoundRobin(metadata, PERSON, NOW)).toBe(false);
    expect(filterOutExcludedCandidates([{ userId: PERSON }], metadata, NOW)).toHaveLength(1);
  });
});

describe("registerReturnToRodizio — the mark that cron records", () => {
  it("counts the return and puts the person out for 24 hours, preserving the rest of the metadata", () => {
    const metadata = recordRoundRobinReturn({ outra_chave: "fica" }, PERSON, NOW);
    expect(metadata.outra_chave).toBe("fica");
    const brands = readRoundRobinReturnMarkers(metadata);
    expect(brands.devolucoes).toBe(1);
    expect(brands.exclusoes).toEqual([
      { user_id: PERSON, ate: new Date(NOW + EXCLUSION_WINDOW_MINUTES * 60_000).toISOString() },
    ]);
  });

  it("the second return adds up, and expired exclusions are pruned", () => {
    const first = recordRoundRobinReturn({}, PERSON, NOW - 48 * 60 * 60_000);
    const second = recordRoundRobinReturn(first, PERSON_B, NOW);
    const brands = readRoundRobinReturnMarkers(second);
    expect(brands.devolucoes).toBe(2);

    expect(brands.exclusoes.map((e) => e.user_id)).toEqual([PERSON_B]);
  });

  it("returning the SAME person again renews the window instead of duplicating the entry", () => {
    const first = recordRoundRobinReturn({}, PERSON, NOW - 60_000);
    const second = recordRoundRobinReturn(first, PERSON, NOW);
    const brands = readRoundRobinReturnMarkers(second);
    expect(brands.exclusoes).toHaveLength(1);
    expect(brands.exclusoes[0]?.ate).toBe(
      new Date(NOW + EXCLUSION_WINDOW_MINUTES * 60_000).toISOString(),
    );
  });
});

describe("selectCandidatasAoRodizio — the lot", () => {
  it("only returns those who passed the gate, each with its own delivery deadline", () => {
    const OTHER = "55555555-5555-4555-8555-555555555555";
    const sel = {
      prazoPorOrg: new Map([
        [ORG, 60],
        [OTHER, 15],
      ]),
      agoraMs: NOW,
    };
    const batch = [
      conversation({ id: "a", entregueEm: min(61) }),
      conversation({ id: "b", entregueEm: min(30) }),
      conversation({ id: "c", organization_id: OTHER, entregueEm: min(16) }),
      conversation({ id: "d", ultimoEventoMotivo: "claim", entregueEm: min(900) }),
    ];
    expect(selectRoundRobinCandidates(batch, sel).map((v) => [v.conversa.id, v.minutos])).toEqual([
      ["a", 60],
      ["c", 15],
    ]);
  });
});

describe("the entire flow, at rule level: delivered by rotation, no response, returns", () => {
  it("off nothing changes; connected returns and the person is left out for 24 hours", () => {
    const delivered = conversation({ entregueEm: min(90) });


    expect(assessRoundRobinDelivery(delivered, selection(null)).candidata).toBe(false);


    const portao = assessRoundRobinDelivery(delivered, selection(60));
    expect(portao.candidata).toBe(true);
    if (!portao.candidata) throw new Error("a conversa deveria passar no portão");
    expect(hasHumanReplySinceDelivery(portao.entregueEm, min(5))).toBe(true);


    expect(hasHumanReplySinceDelivery(portao.entregueEm, null)).toBe(false);
    const metadata = recordRoundRobinReturn(delivered.metadata, PERSON, NOW);
    expect(filterOutExcludedCandidates([{ userId: PERSON }], metadata, NOW)).toEqual([]);
  });
});
