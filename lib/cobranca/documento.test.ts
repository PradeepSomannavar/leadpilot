import { describe, expect, it } from "vitest";

import { normalizeCnpj } from "@/lib/crm-b2b/normalize";

import { documentoDoPagador, exigeDocumento, isValidCnpj, sugestaoDoCadastro } from "./documento";

const CNPJ = ["11", "222", "333", "0001", "81"].join("");
const CPF = ["529", "982", "247", "25"].join("");

describe("Payer document (CPF/CNPJ)", () => {
  it.each([
    ["529.982.247-25", CPF],
    [CPF, CPF],
    ["11.222.333/0001-81", CNPJ],
    [CNPJ, CNPJ],
    [" 11 222 333 0001 81 ", CNPJ],
  ])("%j → %s — mask and spaces leave; the number remains", (raw, expected) => {
    expect(documentoDoPagador(raw)).toBe(expected);
  });

  it("⭐ Receita alphanumeric CNPJ is accepted and normalized to uppercase", () => {
    expect(documentoDoPagador("12.ABC.345/01DE-35")).toBe("12ABC34501DE35");
    expect(documentoDoPagador("12abc34501de35")).toBe("12ABC34501DE35");
  });

  it.each([
    [CPF.slice(0, 10) + "4"],
    ["111.111.111-11"],
    [CNPJ.slice(0, 13) + "2"],
    ["00.000.000/0000-00"],
    ["12ABC34501DE36"],
    ["12ABC34501DEX5"],
    [CPF.slice(0, 10)],
    [CPF + "5"],
    [CNPJ + "1"],
    [CPF.slice(0, 10) + "A"],
    [""],
  ])("%j is rejected", (rawLocal) => {
    expect(documentoDoPagador(rawLocal)).toBeNull();
  });

  it("isValidCnpj checks both digits using weights 5..2,9..2 and 6..2,9..2; letters use code − 48", () => {
    expect(isValidCnpj("11.222.333/0001-81")).toBe(true);
    expect(isValidCnpj("12ABC34501DE35")).toBe(true);
    expect(isValidCnpj("11.222.333/0001-80")).toBe(false);
  });

  it("⭐ Only Asaas requires it, and only when checkout CREATES a customer; resubscribing does not ask again", () => {
    expect(exigeDocumento("asaas", false)).toBe(true);
    expect(exigeDocumento("asaas", true)).toBe(false);
    expect(exigeDocumento("stripe", false)).toBe(false);
    expect(exigeDocumento(null, false)).toBe(false);
  });

  it("Registration CNPJ becomes a suggestion only with correct digits and without a mask", () => {
    expect(sugestaoDoCadastro("11.222.333/0001-81")).toBe(CNPJ);
    expect(sugestaoDoCadastro("11.222.333/0001-82")).toBeNull();
    expect(sugestaoDoCadastro(null)).toBeNull();
  });

  it.each([
    "11.222.333/0001-81",
    CNPJ,
    "11.222.333/0001-00",
    "11.222.333/0001-80",
    "00000000000000",
    "123",
    "12.ABC.345/01DE-35",
    "12abc34501de35",
    "12ABC34501DEX5",
    "12ABC34501DE36",
  ])("Registration and billing accept/reject %j identically", (rawLocal2) => {
    expect(normalizeCnpj(rawLocal2)).toBe(documentoDoPagador(rawLocal2));
  });
});
