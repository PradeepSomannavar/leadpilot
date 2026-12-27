import { describe, expect, it } from "vitest";

import { isContactNameMissing, interpolateTemplate, LITERAL_PLACEHOLDER_REASON, literalPlaceholderReason } from "@/lib/inbox/template-vars";

describe("interpolateTemplate", () => {
  it("replaces name and first_name", () => {
    expect(interpolateTemplate("Hi {{primeiro_nome}}, how are you?", { name: "Rafael Melgaço" })).toBe(
      "Hi Rafael, how are you?",
    );
    expect(interpolateTemplate("Falo com {{nome}}?", { name: "Rafael Melgaço" })).toBe(
      "Falo com Rafael Melgaço?",
    );
  });
  it("tolerates spaces and case in keys", () => {
    expect(interpolateTemplate("Oi {{ Primeiro_Nome }}!", { name: "Ana Paula" })).toBe("Oi Ana!");
  });
  it("no name → keeps the literal (does not break)", () => {
    expect(interpolateTemplate("Oi {{primeiro_nome}}", { name: null })).toBe("Oi {{primeiro_nome}}");
  });
  it("unknown variable → keeps the literal", () => {
    expect(interpolateTemplate("Cupom {{codigo}}", { name: "X" })).toBe("Cupom {{codigo}}");
  });


  it("without name → falls into displayName", () => {
    expect(
      interpolateTemplate("Hi {{primeiro_nome}}, how are you?", {
        name: null,
        displayName: "Rafael Melgaço",
      }),
    ).toBe("Hi Rafael, how are you?");
    expect(
      interpolateTemplate("Falo com {{nome}}?", { name: null, displayName: "Rafael Melgaço" }),
    ).toBe("Falo com Rafael Melgaço?");
  });
  it("blank name → falls into displayName", () => {
    expect(
      interpolateTemplate("Oi {{nome}}", { name: "   ", displayName: "Ana Paula" }),
    ).toBe("Oi Ana Paula");
  });
  it("filled name beats displayName", () => {
    expect(
      interpolateTemplate("Oi {{nome}}", { name: "Rafael Melgaço", displayName: "Cliente 5511" }),
    ).toBe("Oi Rafael Melgaço");
  });
  it("displayName missing or blank → keeps literal", () => {
    expect(interpolateTemplate("Oi {{nome}}", { name: null, displayName: null })).toBe(
      "Oi {{nome}}",
    );
    expect(interpolateTemplate("Oi {{nome}}", { name: null, displayName: "  " })).toBe(
      "Oi {{nome}}",
    );
  });
  it("displayName is trimmed before becoming first_name", () => {


    expect(
      interpolateTemplate("Oi {{primeiro_nome}}!", { name: null, displayName: "Rafael\n Melgaço" }),
    ).toBe("Oi Rafael!");
  });
});

describe("technical identifier does not become a name (ContactName rule)", () => {
  it("technical display_name → keeps the literal and warns", () => {
    const contact = { name: null, displayName: "Contato 543134@lid" };
    expect(interpolateTemplate("Oi {{primeiro_nome}}!", contact)).toBe("Oi {{primeiro_nome}}!");
    expect(isContactNameMissing("Oi {{primeiro_nome}}!", contact)).toBe(true);
  });
  it("technical name falls into people's display_name", () => {
    expect(
      interpolateTemplate("Oi {{nome}}", { name: "5531988887777@c.us", displayName: "Ana Paula" }),
    ).toBe("Oi Ana Paula");
  });
});

describe("faltouNomeDeContato", () => {
  it("true: has a name variable and the contact has no name", () => {
    expect(isContactNameMissing("Hi {{nome}}, how are you?", { name: null })).toBe(true);
    expect(isContactNameMissing("Oi {{primeiro_nome}}!", { name: "", displayName: null })).toBe(true);
  });
  it("false: displayName covers the variable", () => {
    expect(
      isContactNameMissing("Oi {{nome}}", { name: null, displayName: "Rafael Melgaço" }),
    ).toBe(false);
  });
  it("false: filled name covers the variable", () => {
    expect(isContactNameMissing("Oi {{nome}}", { name: "Rafael" })).toBe(false);
  });
  it("false: unknown variable is not a name problem", () => {
    expect(isContactNameMissing("Cupom {{codigo}}", { name: null })).toBe(false);
  });
  it("tolerates spaces and case in the key", () => {
    expect(isContactNameMissing("Oi {{ Primeiro_Nome }}!", { name: null })).toBe(true);
  });
});

describe("motivoDoCuringaLiteral (#2744)", () => {
  it("surviving literal name wildcard → the fixed reason (slash the answer)", () => {
    expect(literalPlaceholderReason("Hi {{nome}}, how are you?", { name: null })).toBe(
      LITERAL_PLACEHOLDER_REASON,
    );
    expect(
      literalPlaceholderReason("Oi {{primeiro_nome}}!", { name: "", displayName: null }),
    ).toBe(LITERAL_PLACEHOLDER_REASON);
  });
  it("contact WITH name → null: nothing barred, the wildcard resolves", () => {
    expect(literalPlaceholderReason("Oi {{nome}}", { name: "Rafael" })).toBeNull();
    expect(
      literalPlaceholderReason("Oi {{nome}}", { name: null, displayName: "Rafael Melgaço" }),
    ).toBeNull();
  });
  it("technical name (Contact …@lid) does not cover the variable → reason (slash)", () => {
    expect(
      literalPlaceholderReason("Oi {{primeiro_nome}}!", {
        name: null,
        displayName: "Contato 543134@lid",
      }),
    ).toBe(LITERAL_PLACEHOLDER_REASON);
  });
  it("unknown key → null: raw `{{codigo}}` is not name problem", () => {
    expect(literalPlaceholderReason("Cupom {{codigo}}", { name: null })).toBeNull();
  });
});

describe("interpolateTemplate: reservation text", () => {
  it("no name, reserve leaves", () => {
    expect(interpolateTemplate('Oi {{primeiro_nome|"aluno"}}', { name: null })).toBe("Oi aluno");
    expect(interpolateTemplate('Oi {{nome|"aluno"}}', { name: null })).toBe("Oi aluno");
  });
  it("with name, reservation is ignored", () => {
    expect(interpolateTemplate('Oi {{primeiro_nome|"aluno"}}', { name: "Ana Paula" })).toBe("Oi Ana");
  });
  it("reserve covers miss: literal wildcard warning does not fire", () => {
    expect(isContactNameMissing('Oi {{primeiro_nome|"aluno"}}', { name: null })).toBe(false);
    expect(isContactNameMissing("Oi {{primeiro_nome}}", { name: null })).toBe(true);
  });
  it("unknown variable with reservation becomes literal", () => {
    expect(interpolateTemplate('Cupom {{codigo|"x"}}', { name: "X" })).toBe('Cupom {{codigo|"x"}}');
  });
});
