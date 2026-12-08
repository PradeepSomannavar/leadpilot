import { describe, expect, it } from "vitest";

import { candidateLinks } from "@/lib/prospecting/links-do-candidato";

describe("Candidate links (Spec 26 §3.1)", () => {
  it("An Instagram website becomes instagram, NOT site", () => {
    const links = candidateLinks({
      website: "https://www.instagram.com/clinica1/",
      socials: [],
      maps_url: null,
    });
    expect(links).toEqual({ instagram: "https://www.instagram.com/clinica1/" });
    expect(links).not.toHaveProperty("site");
  });

  it("An own website becomes site", () => {
    const links = candidateLinks({ website: "https://www.clinica1.com.br/", socials: [] });
    expect(links).toEqual({ site: "https://www.clinica1.com.br/" });
  });

  it("A nonnetwork aggregator such as linktr.ee becomes outro", () => {
    const links = candidateLinks({ website: "https://linktr.ee/clinica1", socials: [] });
    expect(links).toEqual({ outro: "https://linktr.ee/clinica1" });
  });

  it("socials overrides the website for the SAME network", () => {
    const links = candidateLinks({
      website: "https://www.instagram.com/outra",
      socials: ["https://www.instagram.com/oficial"],
    });
    expect(links).toEqual({ instagram: "https://www.instagram.com/oficial" });
  });

  it("LinkedIn in socials becomes linkedin", () => {
    const links = candidateLinks({
      socials: ["https://br.linkedin.com/company/clinica1"],
    });
    expect(links).toEqual({ linkedin: "https://br.linkedin.com/company/clinica1" });
  });

  it("socials keeps only the FIRST address per network", () => {
    const links = candidateLinks({
      socials: [
        "https://www.facebook.com/primeira",
        "https://www.facebook.com/segunda",
      ],
    });
    expect(links).toEqual({ facebook: "https://www.facebook.com/primeira" });
  });

  it("Discards javascript: from website and socials", () => {
    expect(candidateLinks({ website: "javascript:alert(1)", socials: [] })).toEqual({});
    expect(candidateLinks({ socials: ["javascript:alert(1)"] })).toEqual({});
  });

  it("Discards addresses exceeding 1000 characters", () => {
    const long = `https://www.clinica1.com.br/${"a".repeat(1000)}`;
    expect(candidateLinks({ website: long, socials: [] })).toEqual({});
  });

  it("A hostless address becomes neither site nor outro", () => {
    expect(candidateLinks({ website: "not-a-url", socials: [] })).toEqual({});
    expect(candidateLinks({ website: "loja", socials: [] })).toEqual({});
    expect(candidateLinks({ website: "@clinica1", socials: [] })).toEqual({});
  });

  it("Empty or null data returns {} without throwing", () => {
    expect(candidateLinks({})).toEqual({});
    expect(candidateLinks(null)).toEqual({});
    expect(candidateLinks(undefined)).toEqual({});
  });

  it("maps_url becomes google_meu_negocio", () => {
    const links = candidateLinks({ maps_url: "https://maps.app.goo.gl/clinica1" });
    expect(links).toEqual({ google_meu_negocio: "https://maps.app.goo.gl/clinica1" });
  });
});
