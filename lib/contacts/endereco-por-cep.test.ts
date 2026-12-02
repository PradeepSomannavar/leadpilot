import { describe, expect, it } from "vitest";

import {
  CAMPOS_DO_ENDERECO,
  ENDERECO_VAZIO,
  comEnderecoDoCep,
  enderecoDoCep,
  formatarCep,
  normalizarCep,
  temEndereco,
} from "@/lib/contacts/endereco-por-cep";

describe("Normalize CEP", () => {
  it("Accepts the three Brazilian CEP spellings", () => {
    expect(normalizarCep("01310100")).toBe("01310100");
    expect(normalizarCep("01310-100")).toBe("01310100");
    expect(normalizarCep(" 01310 100 ")).toBe("01310100");
  });

  it("Rejects 7 digits, letters and empty without throwing", () => {
    expect(normalizarCep("0131010")).toBeNull();
    expect(normalizarCep("013101000")).toBeNull();
    expect(normalizarCep("ABCDEFGH")).toBeNull();
    expect(normalizarCep("")).toBeNull();
    expect(normalizarCep(null)).toBeNull();
    expect(normalizarCep(undefined)).toBeNull();
  });
});

describe("Format CEP", () => {
  it("Adds a hyphen only for 8 digits", () => {
    expect(formatarCep("01310100")).toBe("01310-100");
    expect(formatarCep("01310-100")).toBe("01310-100");
  });

  it("Returns original text when not 8 digits", () => {
    expect(formatarCep("0131010")).toBe("0131010");
    expect(formatarCep("")).toBe("");
  });
});

describe("Address from CEP", () => {
  it("Translates BrasilAPI response into contact columns", () => {
    expect(
      enderecoDoCep({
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
    const fields = enderecoDoCep({ cep: "80000000", city: "Curitiba", state: "PR" });
    expect(fields).toEqual({ zip_code: "80000-000", city: "Curitiba", state: "PR" });
    expect(fields).not.toHaveProperty("district");
    expect(fields).not.toHaveProperty("street");
  });

  it("Tolerates null responses in any field", () => {
    expect(enderecoDoCep({ cep: null, street: null, district: null, city: "Araucária" })).toEqual({
      city: "Araucária",
    });
  });
});

describe("Include address from CEP", () => {
  const typed = {
    ...ENDERECO_VAZIO,
    number: "120",
    complement: "apto 42",
    district: "Bairro Digitado",
  };

  it("Fills known CEP data WITHOUT touching number or complement", () => {
    const result = comEnderecoDoCep(typed, {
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
    const resultLocal = comEnderecoDoCep(typed, {
      cep: "80000000",
      city: "Curitiba",
      state: "PR",
    });
    expect(resultLocal.district).toBe("Bairro Digitado");
  });
});

describe("Has address", () => {
  it("False only when all seven fields are empty", () => {
    expect(temEndereco(ENDERECO_VAZIO)).toBe(false);
    expect(temEndereco(null)).toBe(false);
    expect(temEndereco({ ...ENDERECO_VAZIO, city: "Curitiba" })).toBe(true);
  });

  it("Covers all seven fields shown on screen", () => {
    expect(CAMPOS_DO_ENDERECO).toEqual([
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
