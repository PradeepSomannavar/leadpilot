import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { canonicalPhoneBR, phoneForDisplay, phoneLookupVariants, samePhone } from "@/lib/channels/phone-variants";

/** REAL payloads captured from the test WABA on 2026-07-29. */
const INBOUND = JSON.parse(
  readFileSync("tests/fixtures/meta/inbound-webhooks.json", "utf8"),
) as Array<{ entry: Array<{ changes: Array<{ value: { contacts?: Array<{ wa_id: string }> } }> }> }>;

const waIdReal = INBOUND[0]!.entry[0]!.changes[0]!.value.contacts![0]!.wa_id;

describe("the case that motivated the module — measured, not supposed", () => {
  it("the real inbound `wa_id` has 12 digits", () => {


    expect(waIdReal).toBe("553198966398");
    expect(waIdReal).toHaveLength(12);
  });

  it("the number we SEND to has 13 — and is the same person", () => {
    expect(samePhone(waIdReal, "5531998966398")).toBe(true);
  });

  it("without the module, the two would be different contacts", () => {

    expect(`+${waIdReal}`).not.toBe("+5531998966398");
  });
});

describe("phoneLookupVariants", () => {
  it("12-digit cell phone gets the ninth COM variant", () => {
    expect(phoneLookupVariants("553198966398")).toEqual(["+553198966398", "+5531998966398"]);
  });

  it("13-digit cell phone gets the variant WITHOUT the ninth", () => {
    expect(phoneLookupVariants("5531998966398")).toEqual(["+5531998966398", "+553198966398"]);
  });

  it("the original ALWAYS comes first — the search tries what arrived before the guess", () => {
    expect(phoneLookupVariants("553198966398")[0]).toBe("+553198966398");
    expect(phoneLookupVariants("5531998966398")[0]).toBe("+5531998966398");
  });

  it("12-digit landline does NOT get a variant — merging two contacts has no way back", () => {


    expect(phoneLookupVariants("553132345678")).toEqual(["+553132345678"]);
    expect(phoneLookupVariants("551123456789")).toEqual(["+551123456789"]);
  });

  it("number from outside Brazil comes out with a single variant", () => {

    expect(phoneLookupVariants("15556320979")).toEqual(["+15556320979"]);
    expect(phoneLookupVariants("351912345678")).toEqual(["+351912345678"]);
  });

  it("foreigner with a FORMAT similar to BR does not get a variant", () => {
    expect(phoneLookupVariants("123498765432")).toEqual(["+123498765432"]);
  });

  it("accepts human formatting and returns E.164", () => {
    expect(phoneLookupVariants("+55 (31) 99896-6398")).toEqual([
      "+5531998966398",
      "+553198966398",
    ]);
  });

  it("Invalid DDD does not generate guess", () => {
    expect(phoneLookupVariants("550198966398")).toEqual(["+550198966398"]);
  });

  it("empty returns empty list, not `+`", () => {
    expect(phoneLookupVariants("")).toEqual([]);
    expect(phoneLookupVariants("abc")).toEqual([]);
  });

  it("13 digits that do NOT start with 9 in place stand alone", () => {

    expect(phoneLookupVariants("5531812345678")).toEqual(["+5531812345678"]);
  });
});

describe("canonicalPhoneBR — CRM saves and shows WITH the ninth", () => {
  it("the case that the operator reads as two numbers is one, with 9", () => {
    expect(canonicalPhoneBR("+553284793302")).toBe("+5532984793302");
    expect(canonicalPhoneBR("+5532984793302")).toBe("+5532984793302");
    expect(samePhone("+553284793302", "+5532984793302")).toBe(true);
  });

  it("12-digit cell phone wins ninth; 13 is already canon", () => {
    expect(canonicalPhoneBR("553198966398")).toBe("+5531998966398");
    expect(canonicalPhoneBR("+55 (31) 99896-6398")).toBe("+5531998966398");
  });

  it("FIXO does not win 9 — merging with an invented cell phone there is no turning back", () => {
    expect(canonicalPhoneBR("553132345678")).toBe("+553132345678");
    expect(canonicalPhoneBR("551123456789")).toBe("+551123456789");
  });

  it("Outside Brazil, no rule is invented", () => {
    expect(canonicalPhoneBR("+595991733685")).toBe("+595991733685");
    expect(canonicalPhoneBR("15556320979")).toBe("+15556320979");
  });

  it("empty phoneForDisplay remains empty", () => {
    expect(phoneForDisplay(null)).toBe("");
    expect(phoneForDisplay("  ")).toBe("");
    expect(phoneForDisplay("+553284793302")).toBe("+5532984793302");
  });
});

describe("samePhone", () => {
  it("is symmetrical", () => {
    expect(samePhone("553198966398", "5531998966398")).toBe(true);
    expect(samePhone("5531998966398", "553198966398")).toBe(true);
  });

  it("different people remain different", () => {
    expect(samePhone("5531998966398", "5531998966399")).toBe(false);
    expect(samePhone("553198966398", "553198966399")).toBe(false);
  });

  it("landline and cell phone with similar digits DO NOT get confused", () => {
    expect(samePhone("553132345678", "5531932345678")).toBe(false);
  });
});
