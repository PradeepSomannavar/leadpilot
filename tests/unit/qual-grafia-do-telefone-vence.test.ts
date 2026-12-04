import { describe, expect, it } from "vitest";

import {
  chooseCanonicalContact,
  type CandidateContact,
} from "@/lib/channels/contato-por-telefone";
import { canonicalPhoneBR, phoneLookupVariants } from "@/lib/channels/phone-variants";

const WITHOUT_NONO = "+553284793302";
const WITH_NONO = "+5532984793302";

const row = (id: string, phone: string | null): CandidateContact => ({
  id,
  phone_number: phone,
});

describe("the premise: the pair exists and one of the spellings is the canonical", () => {
  it("positive control — the two spellings are variants of each other", () => {


    expect(phoneLookupVariants(WITHOUT_NONO)).toContain(WITH_NONO);
    expect(phoneLookupVariants(WITH_NONO)).toContain(WITHOUT_NONO);
  });

  it("the canonical is WITH the ninth digit, for the two entries", () => {
    expect(canonicalPhoneBR(WITHOUT_NONO)).toBe(WITH_NONO);
    expect(canonicalPhoneBR(WITH_NONO)).toBe(WITH_NONO);
  });
});

describe("escolherContatoCanonico", () => {
  it("⭐ the order of arrival does NOT change the answer — it is the defect, in one line", () => {
    const a = row("aaaa-1111", WITHOUT_NONO);
    const b = row("bbbb-2222", WITH_NONO);

    const inOrder = chooseCanonicalContact([a, b], WITHOUT_NONO);
    const inOther = chooseCanonicalContact([b, a], WITHOUT_NONO);

    expect(
      inOrder?.id,
      "a escolha mudou com a ordem das linhas — é exatamente o `.limit(1)` sem `order by`",
    ).toBe(inOther?.id);
  });

  it("⭐ the canonical spelling wins, not the one that arrived first", () => {
    const withoutNono = row("aaaa-1111", WITHOUT_NONO);
    const withNono = row("bbbb-2222", WITH_NONO);



    expect(chooseCanonicalContact([withoutNono, withNono], WITHOUT_NONO)?.id).toBe("bbbb-2222");
    expect(chooseCanonicalContact([withNono, withoutNono], WITH_NONO)?.id).toBe("bbbb-2222");
  });

  it("a line is only returned as is — including the non-canonical one", () => {


    expect(chooseCanonicalContact([row("x", WITHOUT_NONO)], WITHOUT_NONO)?.id).toBe("x");
  });

  it("no candidates, returns null", () => {
    expect(chooseCanonicalContact([], WITHOUT_NONO)).toBeNull();
  });

  it("no canonical candidate: the choice is ARBITRARY but STABLE", () => {


    const p = row("zzzz-9999", null);
    const q = row("mmmm-5555", null);
    expect(chooseCanonicalContact([p, q], WITHOUT_NONO)?.id).toBe("mmmm-5555");
    expect(chooseCanonicalContact([q, p], WITHOUT_NONO)?.id).toBe("mmmm-5555");
  });

  it("fixed and foreign have no pair — and pass intact", () => {
    const fixed = "+553132345678";
    expect(phoneLookupVariants(fixed)).toHaveLength(1);
    expect(chooseCanonicalContact([row("f1", fixed)], fixed)?.id).toBe("f1");

    const gringo = "+14155550123";
    expect(phoneLookupVariants(gringo)).toHaveLength(1);
    expect(chooseCanonicalContact([row("g1", gringo)], gringo)?.id).toBe("g1");
  });
});
