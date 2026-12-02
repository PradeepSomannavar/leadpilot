import { describe, expect, it } from "vitest";

import { normalizeProspect } from "@/lib/prospecting/schema";

function phoneOf(raw: string): string | null {
  return normalizeProspect({ title: "Empresa Exemplo", placeId: "p-3080", phone: raw })?.phone ?? null;
}

describe("Brazilian phones remain unchanged (#3080)", () => {
  it("Without country code, 11-digit mobile and 10-digit landline numbers gain 55", () => {
    expect(phoneOf("(11) 99999-0000")).toBe("+5511999990000");
    expect(phoneOf("(11) 3333-4444")).toBe("+551133334444");
  });

  it("Accepts existing 13-digit E.164 and provider-returned 55 without +", () => {
    expect(phoneOf("+55 11 99999-0000")).toBe("+5511999990000");
    expect(phoneOf("5531999998888")).toBe("+5531999998888");
  });
});

describe("International phones with country codes pass (#3080)", () => {
  it("Portugal, the author's measured case", () => {
    expect(phoneOf("+351 912 345 678")).toBe("+351912345678");
  });

  it("Other country codes tolerate formatting noise and surrounding spaces", () => {
    expect(phoneOf("+1 212 555 1234")).toBe("+12125551234");
    expect(phoneOf(" +44 20 7946 0958 ")).toBe("+442079460958");
    expect(phoneOf("+351 (912) 345-678")).toBe("+351912345678");
  });

  it("Respects E.164 boundaries: 8 digits pass; 7 and 16 do not", () => {
    expect(phoneOf("+12345678")).toBe("+12345678");
    expect(phoneOf("+123456789012345")).toBe("+123456789012345");
    expect(phoneOf("+1234567")).toBeNull();
    expect(phoneOf("+1234567890123456")).toBeNull();
  });

  it("A truncated Brazilian phone with + does not become international", () => {
    expect(phoneOf("+55119999")).toBeNull();
    expect(phoneOf("+55")).toBeNull();
  });
});

describe("Remaining exclusions (#3080)", () => {
  it("CONTROL: numbers without country codes remain Brazilian", () => {
    expect(phoneOf("2125551234")).toBe("+552125551234");
    expect(phoneOf("12345678")).toBeNull();
  });

  it("Boundary: plus alone, spaces, hyphens and short numbers are not phones", () => {
    expect(phoneOf("+")).toBeNull();
    expect(phoneOf("")).toBeNull();
    expect(phoneOf("   ")).toBeNull();
    expect(phoneOf("-")).toBeNull();
    expect(phoneOf("(11) 99999")).toBeNull();
  });

  it("phoneUnformatted still takes precedence over phone", () => {
    const p = normalizeProspect({
      title: "Empresa Exemplo",
      placeId: "p-3080",
      phone: "(11) 3333-4444",
      phoneUnformatted: "+351 912 345 678",
    });
    expect(p?.phone).toBe("+351912345678");
  });
});
