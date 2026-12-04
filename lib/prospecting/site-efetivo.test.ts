import { describe, expect, it } from "vitest";

import {
  INTERVALO_MINIMO_ENTRE_TENTATIVAS_MIN,
  LIMITE_TENTATIVAS,
  precisaDeRede,
  siteEfetivo,
} from "@/lib/prospecting/site-efetivo";
import type { Prospect } from "@/lib/prospecting/schema";
import type { SiteEnrichment } from "@/lib/prospecting/site-classify";

const NOW = "2026-10-15T12:00:00.000Z";

function candidate(fields: Partial<Prospect> = {}): Prospect {
  return {
    key: "k",
    name: "Clínica Vitta",
    phone: null,
    website: null,
    category: null,
    address: null,
    maps_url: null,
    rating: null,
    reviews: null,
    emails: [],
    socials: [],
    site: null,
    ...fields,
  };
}

function verdict(fieldsLocal: Partial<SiteEnrichment> = {}): SiteEnrichment {
  return {
    ver: 1,
    classe: "site-ok",
    problemas: [],
    checklist: { tem: [], falta: [] },
    final_url: "https://vitta.test/",
    http_status: 200,
    tempo_ms: 100,
    conteudo_resumo: null,
    pagespeed: null,
    verificado_em: NOW,
    provisorio: false,
    tentativas: 0,
    ...fieldsLocal,
  };
}

describe("Effective site verdict used by reading (spec 24)", () => {
  it("An existing verdict is returned without website access", () => {
    const stored = verdict({ classe: "site-ruim", problemas: ["sem-https"] });
    expect(siteEfetivo(candidate({ website: "https://vitta.test/", site: stored }), NOW)).toBe(
      stored,
    );
  });

  it("Without website or verdict, immediately derives sem-site without network", () => {
    const effective = siteEfetivo(candidate({ website: "   ", site: null }), NOW);
    expect(effective).not.toBeNull();
    expect(effective!.classe).toBe("sem-site");
    expect(effective!.tempo_ms).toBe(0);
  });

  it("A website without a verdict returns null pending network", () => {
    expect(siteEfetivo(candidate({ website: "https://vitta.test/", site: null }), NOW)).toBeNull();
  });
});

describe("Network eligibility for the site-check button", () => {
  it("Derived sem-site does NOT count because no network work is needed", () => {
    expect(precisaDeRede(candidate({ website: null, site: null }), NOW)).toBe(false);
  });

  it("A populated site without a verdict counts", () => {
    expect(precisaDeRede(candidate({ website: "https://vitta.test/", site: null }), NOW)).toBe(
      true,
    );
  });

  it("A definitive verdict does not count", () => {
    expect(
      precisaDeRede(candidate({ website: "https://vitta.test/", site: verdict() }), NOW),
    ).toBe(false);
  });

  it("A provisional verdict counts only after its interval", () => {
    const reference = Date.parse(NOW);
    const before = verdict({ classe: "fora-do-ar", provisorio: true, tentativas: 1 });
    const early = new Date(reference + 1_000).toISOString();
    const late = new Date(
      reference + (INTERVALO_MINIMO_ENTRE_TENTATIVAS_MIN + 1) * 60_000,
    ).toISOString();
    expect(precisaDeRede(candidate({ website: "https://vitta.test/", site: before }), early)).toBe(
      false,
    );
    expect(precisaDeRede(candidate({ website: "https://vitta.test/", site: before }), late)).toBe(
      true,
    );
  });

  it("A provisional verdict at its attempt limit no longer counts", () => {
    const lateLocal = new Date(
      Date.parse(NOW) + (INTERVALO_MINIMO_ENTRE_TENTATIVAS_MIN + 1) * 60_000,
    ).toISOString();
    const inLimit = verdict({
      classe: "fora-do-ar",
      provisorio: true,
      tentativas: LIMITE_TENTATIVAS,
    });
    expect(precisaDeRede(candidate({ website: "https://vitta.test/", site: inLimit }), lateLocal)).toBe(
      false,
    );
  });
});
