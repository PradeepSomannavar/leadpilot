import { describe, expect, it } from "vitest";

import {
  avaliarEntregaAoRodizio,
  CHAVE_DA_DEVOLUCAO_AO_RODIZIO,
  contarDevolucoesAoRodizio,
  filtrarCandidatosExcluidos,
  houveRespostaHumanaDepoisDaEntrega,
  JANELA_DE_ENTREGA_RECENTE_MINUTOS,
  JANELA_DE_EXCLUSAO_MINUTOS,
  lerMarcasDeDevolucaoAoRodizio,
  lerPrazoDeDevolucaoAoRodizioMinutos,
  MAX_DEVOLUCOES_AO_RODIZIO,
  pessoaExcluidaDoRodizio,
  registrarDevolucaoAoRodizio,
  selecionarCandidatasAoRodizio,
  type ConversaEntregueAoRodizio,
} from "@/lib/escalacao/devolucao-ao-rodizio";

const ORG = "22222222-2222-4222-8222-222222222222";
const PERSON = "11111111-1111-4111-8111-111111111111";
const PERSON_B = "99999999-9999-4999-8999-999999999999";
const NOW = Date.parse("2026-10-16T15:00:00Z");
const min = (n: number) => new Date(NOW - n * 60_000).toISOString();

function conversation(overwrites: Partial<ConversaEntregueAoRodizio> = {}): ConversaEntregueAoRodizio {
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
    expect(lerPrazoDeDevolucaoAoRodizioMinutos(null)).toBeNull();
    expect(lerPrazoDeDevolucaoAoRodizioMinutos({})).toBeNull();
    expect(lerPrazoDeDevolucaoAoRodizioMinutos({ routing: {} })).toBeNull();
    expect(lerPrazoDeDevolucaoAoRodizioMinutos({ routing: { unanswered_return_minutes: null } })).toBeNull();
    expect(lerPrazoDeDevolucaoAoRodizioMinutos({ routing: { unanswered_return_minutes: "60" } })).toBeNull();
    expect(lerPrazoDeDevolucaoAoRodizioMinutos({ routing: { unanswered_return_minutes: 2 } })).toBeNull();
    expect(lerPrazoDeDevolucaoAoRodizioMinutos({ routing: { unanswered_return_minutes: 100_000 } })).toBeNull();
  });

  it("within range returns the integer — the SAME range as the return to agent", () => {
    expect(lerPrazoDeDevolucaoAoRodizioMinutos({ routing: { unanswered_return_minutes: 5 } })).toBe(5);
    expect(lerPrazoDeDevolucaoAoRodizioMinutos({ routing: { unanswered_return_minutes: 60 } })).toBe(60);
    expect(lerPrazoDeDevolucaoAoRodizioMinutos({ routing: { unanswered_return_minutes: 1440 } })).toBe(1440);
  });

  it("not to be confused with the sister knob, in the same routing object", () => {
    const settings = { routing: { handoff_return_after_minutes: 30 } };
    expect(lerPrazoDeDevolucaoAoRodizioMinutos(settings)).toBeNull();
  });
});

describe("reviewEntregaAoRodizio — who wins, and why", () => {
  it("delivered by rotation longer than the deadline, without changed owner: candidate", () => {
    expect(avaliarEntregaAoRodizio(conversation({ entregueEm: min(61) }), selection(60))).toEqual({
      candidata: true,
      minutos: 60,
      entregueEm: min(61),
    });
  });

  it("rule OFF (null deadline): nothing changes — no candidate", () => {
    expect(avaliarEntregaAoRodizio(conversation({ entregueEm: min(500) }), selection(null))).toEqual({
      candidata: false,
      motivo: "sem_prazo",
    });
  });

  it("within the deadline: no refund — even in the exact minute before", () => {
    expect(avaliarEntregaAoRodizio(conversation({ entregueEm: min(59) }), selection(60))).toEqual({
      candidata: false,
      motivo: "dentro_do_prazo",
    });
  });

  it("the LAST attribution event did not come from the rotation: it is left out", () => {
    for (const reason of ["claim", "transfer", "release", null]) {
      expect(avaliarEntregaAoRodizio(conversation({ ultimoEventoMotivo: reason }), selection(60))).toEqual({
        candidata: false,
        motivo: "ultimo_evento_nao_e_rodizio",
      });
    }
  });

  it("Without an owner, there is no delivery to undo: the return has already taken place", () => {
    expect(avaliarEntregaAoRodizio(conversation({ assigned_to_user_id: null }), selection(60))).toEqual({
      candidata: false,
      motivo: "sem_dono",
    });
  });

  it("closed conversation is not returned", () => {
    expect(avaliarEntregaAoRodizio(conversation({ status: "closed" }), selection(60))).toEqual({
      candidata: false,
      motivo: "status_nao_devolvivel",
    });
  });

  it("two returns already made: the conversation stops the cycle", () => {
    const metadata = registrarDevolucaoAoRodizio(
      registrarDevolucaoAoRodizio({}, PERSON, NOW - 120 * 60_000),
      PERSON_B,
      NOW - 60 * 60_000,
    );
    expect(contarDevolucoesAoRodizio(metadata)).toBe(MAX_DEVOLUCOES_AO_RODIZIO);
    expect(avaliarEntregaAoRodizio(conversation({ metadata }), selection(60))).toEqual({
      candidata: false,
      motivo: "ciclos_esgotados",
    });
  });

  it("without a delivery clock: does not return blindly", () => {
    expect(avaliarEntregaAoRodizio(conversation({ entregueEm: null }), selection(60))).toEqual({
      candidata: false,
      motivo: "sem_entrega",
    });
  });

  it("only delivery from the last 3 hours comes in: old stock is out due to 'old_delivery'", () => {

    expect(avaliarEntregaAoRodizio(conversation({ entregueEm: min(179) }), selection(60))).toEqual({
      candidata: true,
      minutos: 60,
      entregueEm: min(179),
    });

    expect(avaliarEntregaAoRodizio(conversation({ entregueEm: min(180) }), selection(60))).toMatchObject({
      candidata: true,
    });

    expect(avaliarEntregaAoRodizio(conversation({ entregueEm: min(181) }), selection(60))).toEqual({
      candidata: false,
      motivo: "entrega_antiga",
    });

    expect(avaliarEntregaAoRodizio(conversation({ entregueEm: min(60 * 24 * 30) }), selection(60))).toEqual({
      candidata: false,
      motivo: "entrega_antiga",
    });
  });

  it("deadline over 3 hours never triggers — when it expires, the delivery is already old stock", () => {


    expect(avaliarEntregaAoRodizio(conversation({ entregueEm: min(120) }), selection(240))).toEqual({
      candidata: false,
      motivo: "dentro_do_prazo",
    });
    expect(avaliarEntregaAoRodizio(conversation({ entregueEm: min(241) }), selection(240))).toEqual({
      candidata: false,
      motivo: "entrega_antiga",
    });

    const idades = Array.from({ length: 61 }, (_, i) => i * 5);
    for (const age of idades) {
      const r = avaliarEntregaAoRodizio(conversation({ entregueEm: min(age) }), selection(240));
      expect(r).toMatchObject({ candidata: false });
    }
  });

  it("the lock is the SAME as the constant: 3 hours", () => {
    expect(JANELA_DE_ENTREGA_RECENTE_MINUTOS).toBe(180);
  });
});

describe("there wasHumanResponseAfterDelivery — half of the messages", () => {
  it("message BEFORE delivery does not count: the conversation is returned", () => {
    expect(houveRespostaHumanaDepoisDaEntrega(min(90), min(120))).toBe(false);
    expect(houveRespostaHumanaDepoisDaEntrega(min(90), null)).toBe(false);
  });

  it("any human message AFTER delivery cancels the return", () => {
    expect(houveRespostaHumanaDepoisDaEntrega(min(90), min(10))).toBe(true);
  });

  it("illegible stamp means 'replied': the conversation stays with the person", () => {
    expect(houveRespostaHumanaDepoisDaEntrega("não é data", min(10))).toBe(true);
  });
});

describe("the 24-hour exclusion — the rotation respects it, and that's what makes it serve", () => {
  it("the person returned leaves the list of rotation candidates", () => {
    const metadata = registrarDevolucaoAoRodizio({}, PERSON, NOW);
    const candidates = [{ userId: PERSON }, { userId: PERSON_B }];
    expect(filtrarCandidatosExcluidos(candidates, metadata, NOW).map((c) => c.userId)).toEqual([PERSON_B]);
    expect(pessoaExcluidaDoRodizio(metadata, PERSON, NOW)).toBe(true);
    expect(pessoaExcluidaDoRodizio(metadata, PERSON_B, NOW)).toBe(false);
  });

  it("the window is 24 hours: before it the person remains away, then returns", () => {
    const metadata = registrarDevolucaoAoRodizio({}, PERSON, NOW);
    const untilMs = NOW + JANELA_DE_EXCLUSAO_MINUTOS * 60_000;
    expect(pessoaExcluidaDoRodizio(metadata, PERSON, untilMs - 1)).toBe(true);
    expect(pessoaExcluidaDoRodizio(metadata, PERSON, untilMs + 1)).toBe(false);
    expect(filtrarCandidatosExcluidos([{ userId: PERSON }], metadata, untilMs + 1)).toHaveLength(1);
  });

  it("without a brand, or with junk metadata, no one is excluded — the rotation remains the same", () => {
    const candidates = [{ userId: PERSON }, { userId: PERSON_B }];
    for (const metadata of [null, undefined, {}, "texto", 42, [], { outro: true }]) {
      expect(filtrarCandidatosExcluidos(candidates, metadata, NOW)).toHaveLength(2);
    }
  });

  it("Malformed deletion or deletion without a legible deadline does not exclude anyone", () => {
    const metadata = {
      [CHAVE_DA_DEVOLUCAO_AO_RODIZIO]: {
        devolucoes: 1,
        exclusoes: [{ user_id: PERSON }, { ate: min(-30) }, null, "x", { user_id: 42, ate: min(-10) }],
      },
    };
    expect(pessoaExcluidaDoRodizio(metadata, PERSON, NOW)).toBe(false);
    expect(filtrarCandidatosExcluidos([{ userId: PERSON }], metadata, NOW)).toHaveLength(1);
  });
});

describe("registerReturnToRodizio — the mark that cron records", () => {
  it("counts the return and puts the person out for 24 hours, preserving the rest of the metadata", () => {
    const metadata = registrarDevolucaoAoRodizio({ outra_chave: "fica" }, PERSON, NOW);
    expect(metadata.outra_chave).toBe("fica");
    const brands = lerMarcasDeDevolucaoAoRodizio(metadata);
    expect(brands.devolucoes).toBe(1);
    expect(brands.exclusoes).toEqual([
      { user_id: PERSON, ate: new Date(NOW + JANELA_DE_EXCLUSAO_MINUTOS * 60_000).toISOString() },
    ]);
  });

  it("the second return adds up, and expired exclusions are pruned", () => {
    const first = registrarDevolucaoAoRodizio({}, PERSON, NOW - 48 * 60 * 60_000);
    const second = registrarDevolucaoAoRodizio(first, PERSON_B, NOW);
    const brands = lerMarcasDeDevolucaoAoRodizio(second);
    expect(brands.devolucoes).toBe(2);

    expect(brands.exclusoes.map((e) => e.user_id)).toEqual([PERSON_B]);
  });

  it("returning the SAME person again renews the window instead of duplicating the entry", () => {
    const first = registrarDevolucaoAoRodizio({}, PERSON, NOW - 60_000);
    const second = registrarDevolucaoAoRodizio(first, PERSON, NOW);
    const brands = lerMarcasDeDevolucaoAoRodizio(second);
    expect(brands.exclusoes).toHaveLength(1);
    expect(brands.exclusoes[0]?.ate).toBe(
      new Date(NOW + JANELA_DE_EXCLUSAO_MINUTOS * 60_000).toISOString(),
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
    expect(selecionarCandidatasAoRodizio(batch, sel).map((v) => [v.conversa.id, v.minutos])).toEqual([
      ["a", 60],
      ["c", 15],
    ]);
  });
});

describe("the entire flow, at rule level: delivered by rotation, no response, returns", () => {
  it("off nothing changes; connected returns and the person is left out for 24 hours", () => {
    const delivered = conversation({ entregueEm: min(90) });


    expect(avaliarEntregaAoRodizio(delivered, selection(null)).candidata).toBe(false);


    const portao = avaliarEntregaAoRodizio(delivered, selection(60));
    expect(portao.candidata).toBe(true);
    if (!portao.candidata) throw new Error("a conversa deveria passar no portão");
    expect(houveRespostaHumanaDepoisDaEntrega(portao.entregueEm, min(5))).toBe(true);


    expect(houveRespostaHumanaDepoisDaEntrega(portao.entregueEm, null)).toBe(false);
    const metadata = registrarDevolucaoAoRodizio(delivered.metadata, PERSON, NOW);
    expect(filtrarCandidatosExcluidos([{ userId: PERSON }], metadata, NOW)).toEqual([]);
  });
});
