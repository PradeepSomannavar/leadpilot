import { describe, expect, it } from "vitest";

import { recusaRegistrada } from "@/lib/lgpd/recusa-registrada";
import {
  campanhaDeProspeccaoDaConversa,
  consentComSemInteresse,
  consentSemASemInteresse,
  ehRecusaSemInteresse,
  JANELA_SEM_CARD_DEPOIS_DA_RECUSA_MS,
  lerRecusaSemInteresse,
  motivoDePerdaSemInteresse,
  recusaSemInteresseRecente,
  situacaoDaRecusaDeOfertas,
} from "@/lib/lgpd/sem-interesse";
import { deriveLgpdFromContact } from "@/lib/agent-engine/guardrails/lgpd/legal-basis";

const NOW = "2026-11-14T12:00:00.000Z";

describe("consentComSemInteresse", () => {
  it("stores refusal in recusaRegistrada format without deleting other purposes", () => {
    const newValue = consentComSemInteresse(
      { transactional: { granted: true }, legitimate_interest: { ref: "LIA-1" } },
      { agora: NOW, origem: "ficha" },
    );
    expect(newValue).not.toBeNull();
    expect(recusaRegistrada(newValue)).toBe(true);
    expect(ehRecusaSemInteresse(newValue)).toBe(true);
    expect(newValue).toMatchObject({
      transactional: { granted: true },
      legitimate_interest: { ref: "LIA-1" },
      marketing: { granted: false, declined_at: NOW, motivo: "sem_interesse", origem: "ficha", anterior: null },
    });
  });

  it("existing marketing consent stops counting as legal basis and is kept for undo", () => {
    const before = { marketing: { granted_at: "2026-01-01T00:00:00Z" } };
    const newValue = consentComSemInteresse(before, { agora: NOW, origem: "conversa_de_prospeccao" });
    const lgpd = deriveLgpdFromContact({ consent: newValue, source: "prospecting" } as never, true);
    expect(lgpd.legalBasis.consentGranted).toBe(false);
    expect((newValue?.marketing as Record<string, unknown>).anterior).toEqual(before.marketing);
  });

  it.each([
    ["declined_at da captação", { marketing: { declined_at: "2026-02-01T00:00:00Z" } }],
    ["granted:false da ficha", { marketing: { granted: false } }],
  ])("does not rewrite existing refusal (%s)", (_r, consent) => {
    expect(consentComSemInteresse(consent, { agora: NOW, origem: "ficha" })).toBeNull();
  });

  it("tolerates null or malformed consent", () => {
    expect(recusaRegistrada(consentComSemInteresse(null, { agora: NOW, origem: "ficha" }))).toBe(true);
    expect(recusaRegistrada(consentComSemInteresse([], { agora: NOW, origem: "ficha" }))).toBe(true);
  });
});

describe("consentSemASemInteresse (undo)", () => {
  it("restores marketing from before refusal", () => {
    const before = { marketing: { granted_at: "2026-01-01T00:00:00Z" }, profiling: { granted: true } };
    const withRejection = consentComSemInteresse(before, { agora: NOW, origem: "ficha" });
    expect(consentSemASemInteresse(withRejection)).toEqual(before);
  });

  it("without previous marketing, absence returns to absence", () => {
    const withRejection = consentComSemInteresse({ profiling: { granted: true } }, { agora: NOW, origem: "ficha" });
    const undone = consentSemASemInteresse(withRejection);
    expect(undone).toEqual({ profiling: { granted: true } });
    expect(recusaRegistrada(undone)).toBe(false);
  });

  it("does not undo revocation originating elsewhere", () => {
    expect(consentSemASemInteresse({ marketing: { declined_at: "2026-02-01T00:00:00Z" } })).toBeNull();
    expect(consentSemASemInteresse({ marketing: { granted: false } })).toBeNull();
    expect(consentSemASemInteresse({})).toBeNull();
  });
});

describe("motivoDePerdaSemInteresse", () => {
  it.each([
    [["Price", "Not interested"], "Not interested"],
    [[{ label: "Sem interesse", categoria: "cliente" }], "Sem interesse"],
    [["NÃO TENHO INTERESSE!"], "NÃO TENHO INTERESSE!"],
    [["Price", "Concorrente"], "other"],
    [[], "other"],
  ])("lost_reasons %j → %s", (list, expected) => {
    expect(motivoDePerdaSemInteresse({ lost_reasons: list })).toBe(expected);
  });

  it("pipeline without settings falls back to 'other'", () => {
    expect(motivoDePerdaSemInteresse(null)).toBe("other");
    expect(motivoDePerdaSemInteresse({})).toBe("other");
  });
});

describe("campanhaDeProspeccaoDaConversa", () => {
  it("only conversation with prospecting_campaign_id is prospecting", () => {
    expect(campanhaDeProspeccaoDaConversa({ prospecting_campaign_id: "c-1" })).toBe("c-1");
    expect(campanhaDeProspeccaoDaConversa({ prospecting_campaign_id: "" })).toBeNull();
    expect(campanhaDeProspeccaoDaConversa({ prospecting_campaign_id: 7 })).toBeNull();
    expect(campanhaDeProspeccaoDaConversa({})).toBeNull();
    expect(campanhaDeProspeccaoDaConversa(null)).toBeNull();
  });
});

describe("lerRecusaSemInteresse — reader of stored format", () => {
  it("returns date and source of refusal stored here", () => {
    const consent = consentComSemInteresse({}, { agora: NOW, origem: "conversa_de_prospeccao" });
    expect(lerRecusaSemInteresse(consent)).toEqual({ declinedAt: NOW, origem: "conversa_de_prospeccao" });
  });

  it("acquisition refusal is not the no-interest refusal", () => {
    expect(lerRecusaSemInteresse({ marketing: { granted: false, declined_at: NOW } })).toBeNull();
    expect(lerRecusaSemInteresse({})).toBeNull();
    expect(lerRecusaSemInteresse(null)).toBeNull();
  });

  it("unreadable date becomes null; unknown source becomes 'ficha'", () => {
    const consent = { marketing: { granted: false, declined_at: "ontem", motivo: "sem_interesse", origem: "x" } };
    expect(lerRecusaSemInteresse(consent)).toEqual({ declinedAt: null, origem: "ficha" });
  });
});

describe("situacaoDaRecusaDeOfertas — data received by conversation panel", () => {
  it("separates no-interest refusal, other-source refusal and absence", () => {
    const withoutInterest = consentComSemInteresse({}, { agora: NOW, origem: "ficha" });
    expect(situacaoDaRecusaDeOfertas(withoutInterest)).toBe("sem_interesse");

    expect(situacaoDaRecusaDeOfertas({ marketing: { declined_at: NOW } })).toBe("outra");
    expect(situacaoDaRecusaDeOfertas({ marketing: { granted: false } })).toBe("outra");
    expect(situacaoDaRecusaDeOfertas({ marketing: { granted: true } })).toBeNull();
    expect(situacaoDaRecusaDeOfertas({})).toBeNull();
    expect(situacaoDaRecusaDeOfertas(null)).toBeNull();
  });
});

describe("recusaSemInteresseRecente — farewell window", () => {
  const now = Date.parse(NOW);
  const consentOf = (msAgo: number) =>
    consentComSemInteresse({}, { agora: new Date(now - msAgo).toISOString(), origem: "conversa_de_prospeccao" });

  it("within window yes; after window no", () => {
    expect(recusaSemInteresseRecente(consentOf(60 * 1000), now)).toBe(true);
    expect(recusaSemInteresseRecente(consentOf(JANELA_SEM_CARD_DEPOIS_DA_RECUSA_MS - 1000), now)).toBe(true);
    expect(recusaSemInteresseRecente(consentOf(JANELA_SEM_CARD_DEPOIS_DA_RECUSA_MS), now)).toBe(false);
    expect(recusaSemInteresseRecente(consentOf(20 * 24 * 60 * 60 * 1000), now)).toBe(false);
  });

  it("without refusal or with unreadable date, does not lock", () => {
    expect(recusaSemInteresseRecente({}, now)).toBe(false);
    expect(
      recusaSemInteresseRecente({ marketing: { granted: false, declined_at: "x", motivo: "sem_interesse" } }, now),
    ).toBe(false);
  });
});
