import { describe, expect, it } from "vitest";

import {
  escolherContatoCanonico,
  type ContatoCandidato,
} from "@/lib/channels/contato-por-telefone";
import { canonicalPhoneBR, phoneLookupVariants } from "@/lib/channels/phone-variants";

const WITHOUT_NONO = "+553284793302";
const WITH_NONO = "+5532984793302";

const row = (id: string, phone: string | null): ContatoCandidato => ({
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

    const inOrder = escolherContatoCanonico([a, b], WITHOUT_NONO);
    const inOther = escolherContatoCanonico([b, a], WITHOUT_NONO);

    expect(
      inOrder?.id,
      "a escolha mudou com a ordem das linhas — é exatamente o `.limit(1)` sem `order by`",
    ).toBe(inOther?.id);
  });

  it("⭐ the canonical spelling wins, not the one that arrived first", () => {
    const withoutNono = row("aaaa-1111", WITHOUT_NONO);
    const withNono = row("bbbb-2222", WITH_NONO);



    expect(escolherContatoCanonico([withoutNono, withNono], WITHOUT_NONO)?.id).toBe("bbbb-2222");
    expect(escolherContatoCanonico([withNono, withoutNono], WITH_NONO)?.id).toBe("bbbb-2222");
  });

  it("a line is only returned as is — including the non-canonical one", () => {


    expect(escolherContatoCanonico([row("x", WITHOUT_NONO)], WITHOUT_NONO)?.id).toBe("x");
  });

  it("no candidates, returns null", () => {
    expect(escolherContatoCanonico([], WITHOUT_NONO)).toBeNull();
  });

  it("no canonical candidate: the choice is ARBITRARY but STABLE", () => {


    const p = row("zzzz-9999", null);
    const q = row("mmmm-5555", null);
    expect(escolherContatoCanonico([p, q], WITHOUT_NONO)?.id).toBe("mmmm-5555");
    expect(escolherContatoCanonico([q, p], WITHOUT_NONO)?.id).toBe("mmmm-5555");
  });

  it("fixed and foreign have no pair — and pass intact", () => {
    const fixed = "+553132345678";
    expect(phoneLookupVariants(fixed)).toHaveLength(1);
    expect(escolherContatoCanonico([row("f1", fixed)], fixed)?.id).toBe("f1");

    const gringo = "+14155550123";
    expect(phoneLookupVariants(gringo)).toHaveLength(1);
    expect(escolherContatoCanonico([row("g1", gringo)], gringo)?.id).toBe("g1");
  });
});
