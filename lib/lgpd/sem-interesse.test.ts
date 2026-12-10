import { describe, expect, it } from "vitest";

import { recordedRejection } from "@/lib/lgpd/rejection-recorded";
import {
  conversationProspectingCampaign,
  consentWithNotInterested,
  consentWithoutNotInterested,
  isNotInterestedRejection,
  NO_CARD_WINDOW_AFTER_REJECTION_MS,
  readNotInterestedRejection,
  notInterestedLossReason,
  recentNotInterestedRejection,
  offerRejectionStatus,
} from "@/lib/lgpd/not-interested";
import { deriveLgpdFromContact } from "@/lib/agent-engine/guardrails/lgpd/legal-basis";

const NOW = "2026-11-14T12:00:00.000Z";

describe("consentComSemInteresse", () => {
  it("stores refusal in recusaRegistrada format without deleting other purposes", () => {
    const newValue = consentWithNotInterested(
      { transactional: { granted: true }, legitimate_interest: { ref: "LIA-1" } },
      { agora: NOW, origem: "ficha" },
    );
    expect(newValue).not.toBeNull();
    expect(recordedRejection(newValue)).toBe(true);
    expect(isNotInterestedRejection(newValue)).toBe(true);
    expect(newValue).toMatchObject({
      transactional: { granted: true },
      legitimate_interest: { ref: "LIA-1" },
      marketing: { granted: false, declined_at: NOW, motivo: "sem_interesse", origem: "ficha", anterior: null },
    });
  });

  it("existing marketing consent stops counting as legal basis and is kept for undo", () => {
    const before = { marketing: { granted_at: "2026-01-01T00:00:00Z" } };
    const newValue = consentWithNotInterested(before, { agora: NOW, origem: "conversa_de_prospeccao" });
    const lgpd = deriveLgpdFromContact({ consent: newValue, source: "prospecting" } as never, true);
    expect(lgpd.legalBasis.consentGranted).toBe(false);
    expect((newValue?.marketing as Record<string, unknown>).anterior).toEqual(before.marketing);
  });

  it.each([
    ["declined_at da captação", { marketing: { declined_at: "2026-02-01T00:00:00Z" } }],
    ["granted:false da ficha", { marketing: { granted: false } }],
  ])("does not rewrite existing refusal (%s)", (_r, consent) => {
    expect(consentWithNotInterested(consent, { agora: NOW, origem: "ficha" })).toBeNull();
  });

  it("tolerates null or malformed consent", () => {
    expect(recordedRejection(consentWithNotInterested(null, { agora: NOW, origem: "ficha" }))).toBe(true);
    expect(recordedRejection(consentWithNotInterested([], { agora: NOW, origem: "ficha" }))).toBe(true);
  });
});

describe("consentSemASemInteresse (undo)", () => {
  it("restores marketing from before refusal", () => {
    const before = { marketing: { granted_at: "2026-01-01T00:00:00Z" }, profiling: { granted: true } };
    const withRejection = consentWithNotInterested(before, { agora: NOW, origem: "ficha" });
    expect(consentWithoutNotInterested(withRejection)).toEqual(before);
  });

  it("without previous marketing, absence returns to absence", () => {
    const withRejection = consentWithNotInterested({ profiling: { granted: true } }, { agora: NOW, origem: "ficha" });
    const undone = consentWithoutNotInterested(withRejection);
    expect(undone).toEqual({ profiling: { granted: true } });
    expect(recordedRejection(undone)).toBe(false);
  });

  it("does not undo revocation originating elsewhere", () => {
    expect(consentWithoutNotInterested({ marketing: { declined_at: "2026-02-01T00:00:00Z" } })).toBeNull();
    expect(consentWithoutNotInterested({ marketing: { granted: false } })).toBeNull();
    expect(consentWithoutNotInterested({})).toBeNull();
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
    expect(notInterestedLossReason({ lost_reasons: list })).toBe(expected);
  });

  it("pipeline without settings falls back to 'other'", () => {
    expect(notInterestedLossReason(null)).toBe("other");
    expect(notInterestedLossReason({})).toBe("other");
  });
});

describe("campanhaDeProspeccaoDaConversa", () => {
  it("only conversation with prospecting_campaign_id is prospecting", () => {
    expect(conversationProspectingCampaign({ prospecting_campaign_id: "c-1" })).toBe("c-1");
    expect(conversationProspectingCampaign({ prospecting_campaign_id: "" })).toBeNull();
    expect(conversationProspectingCampaign({ prospecting_campaign_id: 7 })).toBeNull();
    expect(conversationProspectingCampaign({})).toBeNull();
    expect(conversationProspectingCampaign(null)).toBeNull();
  });
});

describe("lerRecusaSemInteresse — reader of stored format", () => {
  it("returns date and source of refusal stored here", () => {
    const consent = consentWithNotInterested({}, { agora: NOW, origem: "conversa_de_prospeccao" });
    expect(readNotInterestedRejection(consent)).toEqual({ declinedAt: NOW, origem: "conversa_de_prospeccao" });
  });

  it("acquisition refusal is not the no-interest refusal", () => {
    expect(readNotInterestedRejection({ marketing: { granted: false, declined_at: NOW } })).toBeNull();
    expect(readNotInterestedRejection({})).toBeNull();
    expect(readNotInterestedRejection(null)).toBeNull();
  });

  it("unreadable date becomes null; unknown source becomes 'ficha'", () => {
    const consent = { marketing: { granted: false, declined_at: "ontem", motivo: "sem_interesse", origem: "x" } };
    expect(readNotInterestedRejection(consent)).toEqual({ declinedAt: null, origem: "ficha" });
  });
});

describe("situacaoDaRecusaDeOfertas — data received by conversation panel", () => {
  it("separates no-interest refusal, other-source refusal and absence", () => {
    const withoutInterest = consentWithNotInterested({}, { agora: NOW, origem: "ficha" });
    expect(offerRejectionStatus(withoutInterest)).toBe("sem_interesse");

    expect(offerRejectionStatus({ marketing: { declined_at: NOW } })).toBe("outra");
    expect(offerRejectionStatus({ marketing: { granted: false } })).toBe("outra");
    expect(offerRejectionStatus({ marketing: { granted: true } })).toBeNull();
    expect(offerRejectionStatus({})).toBeNull();
    expect(offerRejectionStatus(null)).toBeNull();
  });
});

describe("recusaSemInteresseRecente — farewell window", () => {
  const now = Date.parse(NOW);
  const consentOf = (msAgo: number) =>
    consentWithNotInterested({}, { agora: new Date(now - msAgo).toISOString(), origem: "conversa_de_prospeccao" });

  it("within window yes; after window no", () => {
    expect(recentNotInterestedRejection(consentOf(60 * 1000), now)).toBe(true);
    expect(recentNotInterestedRejection(consentOf(NO_CARD_WINDOW_AFTER_REJECTION_MS - 1000), now)).toBe(true);
    expect(recentNotInterestedRejection(consentOf(NO_CARD_WINDOW_AFTER_REJECTION_MS), now)).toBe(false);
    expect(recentNotInterestedRejection(consentOf(20 * 24 * 60 * 60 * 1000), now)).toBe(false);
  });

  it("without refusal or with unreadable date, does not lock", () => {
    expect(recentNotInterestedRejection({}, now)).toBe(false);
    expect(
      recentNotInterestedRejection({ marketing: { granted: false, declined_at: "x", motivo: "sem_interesse" } }, now),
    ).toBe(false);
  });
});
