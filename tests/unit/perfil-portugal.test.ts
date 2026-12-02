// @vitest-environment node
import { describe, expect, it } from "vitest";

import { anonymize, detectResidualPii, padroesDePii } from "@/lib/ai/anonymize";
import {
  citacaoDaLei,
  isValidNif,
  PERFIS_DO_PAIS,
  paisesOferecidos,
  perfilDoPais,
} from "@/lib/legal/perfil-do-pais";
import {
  HOLIDAYS_PT_ISO,
  PRIMEIRO_ANO_COBERTO,
  ULTIMO_ANO_COBERTO,
  feriadosDePortugalDoAno,
} from "@/lib/lgpd/holidays-pt";
import { computeDueAt } from "@/lib/lgpd/sla";
import { contactCreateSchemaDoPais } from "@/lib/schemas/contacts";

describe("profile of Portugal (issue #1946)", () => {
  it("Portugal is in the registry AND in the selector, with the revised law (doc 88)", () => {
    expect(Object.keys(PERFIS_DO_PAIS)).toContain("PT");
    const codes = paisesOferecidos().map((p) => p.codigo);
    expect(codes).toContain("BR");
    expect(codes).toContain("PT");
  });

  it("the PT profile does not go down to Brazil when requested by code", () => {
    const perfil = perfilDoPais("PT");
    expect(perfil.codigo).toBe("PT");
    expect(perfil.nome).toBe("Portugal");
    expect(perfil.documento.rotulo).toBe("NIF");
    expect(perfil.telefoneExemplo).toBe("+351912345678");
  });

  it("NIF document accepts the control digit (public mod-11) and spaced", () => {
    expect(isValidNif("123456789")).toBe(true);
    expect(isValidNif("123 456 789")).toBe(true);
    expect(perfilDoPais("PT").documento.valida("123456789")).toBe(true);
  });

  it("NIF document refuses swapped, repeated digits and Brazilian CPF", () => {
    expect(isValidNif("123456788")).toBe(false);
    expect(isValidNif("999999999")).toBe(false);
    expect(perfilDoPais("PT").documento.valida("52998224725")).toBe(false);
  });

  it("the Portuguese document confers a digit, it is not just a form", () => {
    expect(perfilDoPais("PT").documento.confereDigito).toBe(true);
    expect(perfilDoPais("PT").documento.exemplo).toBe("123 456 789");

    expect(perfilDoPais("PT").documento.normaliza("123 456 789")).toBe("123456789");
  });

  it("the telephone example is from Portugal, not the Brazilian DDI", () => {
    expect(perfilDoPais("PT").telefoneExemplo).toMatch(/^\+351/);
    expect(perfilDoPais("PT").telefoneExemplo).not.toMatch(/^\+55/);
  });

  it("the telephone example for every country passes the validation of the form itself", () => {


    for (const perfil of Object.values(PERFIS_DO_PAIS)) {
      const r = contactCreateSchemaDoPais(perfil).safeParse({
        phone_number: perfil.telefoneExemplo,
      });
      expect(r.success, `${perfil.codigo}: ${perfil.telefoneExemplo}`).toBe(true);
    }
  });

  it("the law is GDPR (EU) 2016/679, art. 15th, reviewed by AI and cited in common format", () => {

    const lei = perfilDoPais("PT").lei;
    expect(lei?.nome).toBe("RGPD");
    expect(lei?.revisada).toBe(true);

    expect(lei?.revisadaPorIa).toBe(true);

    expect(lei?.rotuloNoDocumento).toBe("Direito exercido");

    expect(citacaoDaLei(perfilDoPais("PT"))).toBe("RGPD art. 15.º (Regulation (EU) 2016/679)");
  });

  it("only Portugal declares AI review — the warning on the screen talks about GDPR and NIF", () => {
    const byIa = Object.values(PERFIS_DO_PAIS)
      .filter((p) => p.lei?.revisadaPorIa)
      .map((p) => p.codigo);
    expect(byIa).toEqual(["PT"]);
    expect(perfilDoPais("BR").lei).toEqual({
      nome: "LGPD",
      numero: "Lei nº 13.709/2018",
      artigo: "Art. 18, II",
      revisada: true,
      rotuloNoDocumento: "Direito exercido",
    });
  });

  it("public checksum does NOT open the list door without revised law", () => {
    const sintetico = {
      ...perfilDoPais("PT"),
      codigo: "QZ",
      nome: "Quiztão",
      lei: { ...perfilDoPais("PT").lei!, revisada: false },
    };
    PERFIS_DO_PAIS.QZ = sintetico;
    try {
      expect(sintetico.documento.confereDigito).toBe(true);
      expect(paisesOferecidos().some((p) => p.codigo === "QZ")).toBe(false);
      expect(citacaoDaLei(sintetico)).toBeNull();
    } finally {
      delete PERFIS_DO_PAIS.QZ;
    }
  });

  it("padroesDePii declares telephone number, IBAN, NIF and postal code", () => {
    const types = padroesDePii([perfilDoPais("PT")]).map((p) => p.tipo);
    expect(types).toEqual(["telefonePT", "iban", "nif", "codigoPostal", "email", "phone"]);
  });

  it("the anonymizer writes the Portuguese NIF and postal code", () => {
    const patterns = padroesDePii([perfilDoPais("PT")]);
    const textTurvo = anonymize("o NIF é 123456789 e mora no 1234-567", patterns);
    expect(textTurvo.anonymized).toContain("[NIF]");
    expect(textTurvo.anonymized).toContain("[CODIGO_POSTAL]");
    expect(textTurvo.anonymized).not.toContain("123456789");
    expect(detectResidualPii("123456789 e 1234-567", patterns)).not.toBeNull();
  });

  it("the mask covers the forms that AT accepts, the IBAN and +351 (#2345)", () => {
    const patterns = padroesDePii([perfilDoPais("PT")]);
    const text =
      "NIF PT123456789 e 123 456 789; IBAN PT50 0002 0123 1234 5678 9015 4; postal 1234 567; zap +351 912 345 678";
    const r = anonymize(text, patterns);
    expect(r.anonymized).toContain("[NIF]");
    expect(r.anonymized).toContain("[IBAN]");
    expect(r.anonymized).toContain("[CODIGO_POSTAL]");
    expect(r.anonymized).toContain("[TELEFONE]");
    expect(r.anonymized).not.toContain("123456789");
    expect(r.anonymized).not.toContain("123 456 789");
    expect(r.anonymized).not.toContain("PT50");
    expect(r.anonymized).not.toContain("+351");

    expect(detectResidualPii(r.anonymized, patterns)).toBeNull();
  });

  it("+351 is not eaten by the NIF: the phone comes first in the list (#2345)", () => {
    const patterns = padroesDePii([perfilDoPais("PT")]);
    const r = anonymize("zap +351 912 345 678", patterns);
    expect(r.anonymized).toBe("zap [TELEFONE]");
  });

  it("the Brazilian CPF is NOT confused with the Portuguese NIF", () => {


    const patterns = padroesDePii([perfilDoPais("PT")]);
    const text = anonymize("CPF 52998224725 por aqui", patterns);
    expect(text.hits.some((h) => h.type === "nif")).toBe(false);
    expect(detectResidualPii("52998224725", patterns)).not.toBe("nif");
  });

  it("the calendar is that of mandatory holidays: Carnival (optional) does not skip working days", () => {

    const yearsCobertos = ULTIMO_ANO_COBERTO - PRIMEIRO_ANO_COBERTO + 1;
    expect(HOLIDAYS_PT_ISO).toHaveLength(12 * yearsCobertos);
    expect(HOLIDAYS_PT_ISO).toContain("2027-03-26");
    expect(HOLIDAYS_PT_ISO).not.toContain("2026-02-17");

    const wins = computeDueAt(
      new Date("2026-02-16T10:00:00Z"),
      1,
      new Set(perfilDoPais("PT").calendario.feriados),
    );
    expect(wins.toISOString().slice(0, 10)).toBe("2026-02-17");
  });

  it("the calculation reproduces the five years that the table listed by hand (#2346)", () => {

    const known: Array<[number, string, string]> = [
      [2026, "2026-04-03", "2026-06-04"],
      [2027, "2027-03-26", "2027-05-27"],
      [2028, "2028-04-14", "2028-06-15"],
      [2029, "2029-03-30", "2029-05-31"],
      [2030, "2030-04-19", "2030-06-20"],
    ];
    for (const [year, fridaySaint, bodyOfDeus] of known) {
      const holidays = feriadosDePortugalDoAno(year);
      expect(holidays).toHaveLength(12);
      expect(holidays).toContain(fridaySaint);
      expect(holidays).toContain(bodyOfDeus);
    }
  });

  it("coverage reaches the current year + 2 — otherwise the term counts without holidays (#2346)", () => {
    const target = new Date().getFullYear() + 2;
    expect(ULTIMO_ANO_COBERTO).toBeGreaterThanOrEqual(target);
    expect(HOLIDAYS_PT_ISO).toContain(`${target}-12-25`);
    expect(feriadosDePortugalDoAno(target)).toHaveLength(12);
  });

  it("after 2030 the calendar follows the official Easter (#2346)", () => {


    const expected = [
      "2031-04-11",
      "2031-06-12",
      "2035-03-23",
      "2035-05-24",
      "2038-04-23",
      "2038-06-24",
    ];
    for (const d of expected) {
      expect(HOLIDAYS_PT_ISO).toContain(d);
    }
  });
});
