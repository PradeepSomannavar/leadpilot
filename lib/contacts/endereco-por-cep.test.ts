import { describe, expect, it } from "vitest";

import {
  ADDRESS_FIELDS,
  EMPTY_ADDRESS,
  withCepAddress,
  addressFromCep,
  formatCep,
  normalizeCep,
  hasAddress,
} from "@/lib/contacts/endereco-por-cep";

describe("Normalize CEP", () => {
  it("Accepts the three Brazilian CEP spellings", () => {
    expect(normalizeCep("01310100")).toBe("01310100");
    expect(normalizeCep("01310-100")).toBe("01310100");
    expect(normalizeCep(" 01310 100 ")).toBe("01310100");
  });

  it("Rejects 7 digits, letters and empty without throwing", () => {
    expect(normalizeCep("0131010")).toBeNull();
    expect(normalizeCep("013101000")).toBeNull();
    expect(normalizeCep("ABCDEFGH")).toBeNull();
    expect(normalizeCep("")).toBeNull();
    expect(normalizeCep(null)).toBeNull();
    expect(normalizeCep(undefined)).toBeNull();
  });
});

describe("Format CEP", () => {
  it("Adds a hyphen only for 8 digits", () => {
    expect(formatCep("01310100")).toBe("01310-100");
    expect(formatCep("01310-100")).toBe("01310-100");
  });

  it("Returns original text when not 8 digits", () => {
    expect(formatCep("0131010")).toBe("0131010");
    expect(formatCep("")).toBe("");
  });
});

describe("Address from CEP", () => {
  it("Translates BrasilAPI response into contact columns", () => {
    expect(
      addressFromCep({
        cep: "80000000",
        street: "Rua XV de Novembro",
        district: "Centro",
        city: "Curitiba",
        state: "pr",
      }),
    ).toEqual({
      zip_code: "80000-000",
      street: "Rua XV de Novembro",
      district: "Centro",
      city: "Curitiba",
      state: "PR",
    });
  });

  it("Returns no empty field because empty must not erase existing values", () => {
    const fields = addressFromCep({ cep: "80000000", city: "Curitiba", state: "PR" });
    expect(fields).toEqual({ zip_code: "80000-000", city: "Curitiba", state: "PR" });
    expect(fields).not.toHaveProperty("district");
    expect(fields).not.toHaveProperty("street");
  });

  it("Tolerates null responses in any field", () => {
    expect(addressFromCep({ cep: null, street: null, district: null, city: "Araucária" })).toEqual({
      city: "Araucária",
    });
  });
});

describe("Include address from CEP", () => {
  const typed = {
    ...EMPTY_ADDRESS,
    number: "120",
    complement: "apto 42",
    district: "Bairro Digitado",
  };

  it("Fills known CEP data WITHOUT touching number or complement", () => {
    const result = withCepAddress(typed, {
      cep: "80000000",
      street: "Rua XV de Novembro",
      district: "Centro",
      city: "Curitiba",
      state: "PR",
    });

    expect(result.number).toBe("120");
    expect(result.complement).toBe("apto 42");
    expect(result.street).toBe("Rua XV de Novembro");
    expect(result.district).toBe("Centro");
    expect(result.city).toBe("Curitiba");
    expect(result.state).toBe("PR");
    expect(result.zip_code).toBe("80000-000");
  });

  it("A CEP without district does not erase the manually typed district", () => {
    const resultLocal = withCepAddress(typed, {
      cep: "80000000",
      city: "Curitiba",
      state: "PR",
    });
    expect(resultLocal.district).toBe("Bairro Digitado");
  });
});

describe("Has address", () => {
  it("False only when all seven fields are empty", () => {
    expect(hasAddress(EMPTY_ADDRESS)).toBe(false);
    expect(hasAddress(null)).toBe(false);
    expect(hasAddress({ ...EMPTY_ADDRESS, city: "Curitiba" })).toBe(true);
  });

  it("Covers all seven fields shown on screen", () => {
    expect(ADDRESS_FIELDS).toEqual([
      "zip_code",
      "street",
      "number",
      "complement",
      "district",
      "city",
      "state",
    ]);
  });
});
