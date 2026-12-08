import { describe, expect, it } from "vitest";

import {
  classifyInbound,
  detectDeviation,
  isAcknowledgmentOrSilence,
  normalizeFieldValue,
  wasQuestionSentInTexts,
  valueMatchesType,
  type PendingCaptureField,
  datesFromText,
  hasResponseEvidence,
  textMentionsOption,
} from "./captura-do-fluxo";

const field = (
  type: PendingCaptureField["type"],
  extra: Partial<PendingCaptureField> = {},
): PendingCaptureField => ({ key: "campo", label: "Field", type, ...extra });

describe("normalizarValorDoCampo", () => {
  it("normalizes Brazilian dates to YYYY-MM-DD", () => {
    const r = normalizeFieldValue(
      field("date", { key: "nascimento", label: "Date of birth" }),
      "nasci em 10/05/1990",
      { exigirContexto: false },
    );
    expect(r).toEqual({ key: "nascimento", valor: "1990-05-10", bruto: "nasci em 10/05/1990" });
  });

  it("normalizes ISO dates", () => {
    const r = normalizeFieldValue(field("date"), "1990-05-10", { exigirContexto: false });
    expect(r?.valor).toBe("1990-05-10");
  });

  it("year-like numbers require plausible ranges", () => {
    const c = field("number", { key: "ano", label: "Ano da moto" });
    expect(normalizeFieldValue(c, "2020", { exigirContexto: false })?.valor).toBe("2020");
    expect(normalizeFieldValue(c, "24", { exigirContexto: false })).toBeNull();
  });

  it("numbers understand mil", () => {
    const c = field("number", { key: "km", label: "Km rodados" });
    expect(normalizeFieldValue(c, "rodei 50 mil", { exigirContexto: false })?.valor).toBe("50000");
  });

  it("booleans capture short yes/no", () => {
    const c = field("boolean", { key: "cnh", label: "CNH" });
    expect(normalizeFieldValue(c, "tenho cnh", { exigirContexto: false })?.valor).toBe("true");
    expect(normalizeFieldValue(c, "não tenho cnh", { exigirContexto: false })?.valor).toBe("false");
  });

  it("booleans do NOT capture long contextless messages", () => {
    const c = field("boolean", { key: "cnh", label: "CNH" });
    expect(
      normalizeFieldValue(c, "tenho interesse em uma moto", { exigirContexto: false }),
    ).toBeNull();
  });

  it("booleans reject tenho interesse even with weak context (2026-09-18 case)", () => {
    const c = field("boolean", { key: "cnh", label: "CNH" });
    expect(
      normalizeFieldValue(c, "tenho interesse em comprar uma moto", { exigirContexto: false }),
    ).toBeNull();

    expect(normalizeFieldValue(c, "tenho cnh", { exigirContexto: false })?.valor).toBe("true");
  });

  it("selects matching options", () => {
    const c = field("select", {
      key: "pagamento",
      label: "Payment method",
      options: ["Financiamento", "À vista"],
    });
    expect(normalizeFieldValue(c, "quero financiamento", { exigirContexto: false })?.valor).toBe(
      "Financiamento",
    );
  });

  it("regex never captures free text", () => {
    expect(normalizeFieldValue(field("text"), "São Paulo", { exigirContexto: false })).toBeNull();
  });
});

describe("classificarInbound", () => {
  it("matching rules produce respondeu", () => {
    const r = classifyInbound(field("boolean", { key: "cnh", label: "CNH" }), "tenho cnh");
    expect(r.resultado).toBe("respondeu");
  });

  it("customer questions about other subjects produce desviou", () => {
    const r = classifyInbound(field("text", { key: "nome", label: "Name" }), "quanto custa a moto?");
    expect(r.resultado).toBe("desviou");
  });

  it("short acknowledgments produce ignorou", () => {
    expect(classifyInbound(field("text", { key: "nome", label: "Name" }), "ok").resultado).toBe(
      "ignorou",
    );
    expect(classifyInbound(field("text", { key: "nome", label: "Name" }), "👍").resultado).toBe(
      "ignorou",
    );
  });

  it("substantive unmatched text produces nao_identificado", () => {
    expect(
      classifyInbound(field("text", { key: "cidade", label: "City" }), "moro em Campinas").resultado,
    ).toBe("nao_identificado");
  });
});

describe("detectarDesvio / ehAcenoOuSilencio", () => {
  it("detects questions and requests", () => {
    expect(detectDeviation("vocês aceitam troca?")).toBe(true);
    expect(detectDeviation("quero ver o catálogo")).toBe(true);
    expect(detectDeviation("moro em Campinas")).toBe(false);
  });

  it("acknowledgments include empty text and emoji", () => {
    expect(isAcknowledgmentOrSilence("")).toBe(true);
    expect(isAcknowledgmentOrSilence("🎉🎉")).toBe(true);
    expect(isAcknowledgmentOrSilence("blz")).toBe(true);
    expect(isAcknowledgmentOrSilence("moro em Campinas")).toBe(false);
  });
});

describe("perguntaSaiuNosTextos", () => {
  it("recognizes paraphrased questions", () => {
    const question = "Qual é o ano da moto?";
    expect(wasQuestionSentInTexts(question, ["Sobre a moto, me diz o ano dela?"])).toBe(true);
  });

  it("does not recognize unasked questions", () => {
    expect(wasQuestionSentInTexts("Qual é o ano da moto?", ["Ótimo, temos várias opções!"])).toBe(false);
  });
});

describe("valorBateComTipo — model flow_collect respects types", () => {
  it("number rejects ok and accepts numbers instead of inventing troca_ano", () => {
    const year = field("number", { key: "troca_ano", label: "Ano" });
    expect(valueMatchesType(year, "ok")).toBe(false);
    expect(valueMatchesType(year, "2019")).toBe(true);
    expect(valueMatchesType(year, "120.000")).toBe(true);
  });

  it("boolean rejects free text and accepts yes/no", () => {
    const doc = field("boolean", { key: "doc", label: "Documentação" });
    expect(valueMatchesType(doc, "mais ou menos")).toBe(false);
    expect(valueMatchesType(doc, "sim")).toBe(true);
    expect(valueMatchesType(doc, "true")).toBe(true);
  });

  it("select rejects unlisted values", () => {
    const c = field("select", { key: "cor", label: "Color", options: ["Azul", "Vermelha"] });
    expect(valueMatchesType(c, "verde")).toBe(false);
    expect(valueMatchesType(c, "azul")).toBe(true);
  });

  it("text accepts any nonempty value", () => {
    const t = field("text", { key: "obs", label: "Note" });
    expect(valueMatchesType(t, "qualquer coisa")).toBe(true);
    expect(valueMatchesType(t, "")).toBe(false);
  });
});

describe("CPF type — proof finding 7 (#1130)", () => {
  const cpf = { key: "cpf", label: "CPF", type: "cpf" as const };

  it("valid CPF with optional punctuation becomes digits only", () => {
    expect(classifyInbound(cpf, "529.982.247-25")).toEqual({
      resultado: "respondeu",
      captura: { key: "cpf", valor: "52998224725", bruto: "529.982.247-25" },
    });
    expect(classifyInbound(cpf, "meu cpf 52998224725").resultado).toBe("respondeu");
  });

  it("invalid check digits are NOT answers; question remains", () => {
    expect(classifyInbound(cpf, "123.456.789-00").resultado).not.toBe("respondeu");
    expect(valueMatchesType(cpf, "12345678900")).toBe(false);
    expect(valueMatchesType(cpf, "52998224725")).toBe(true);
  });
});

describe("respostaTemLastro", () => {
  const yearLocal = { key: "ano_troca", label: "Ano da moto", type: "number" as const };
  const km = { key: "km", label: "Quilometragem", type: "number" as const };
  const model = { key: "modelo", label: "Model", type: "select" as const, options: ["CG 160", "Other"] };
  const name = { key: "nome", label: "Full name", type: "text" as const };
  const cnh = { key: "cnh", label: "Tem CNH", type: "boolean" as const };

  it("selected options must appear in text", () => {
    expect(hasResponseEvidence(model, "Other", "moto de uns 15 mil", { perguntaAtual: true })).toBe(false);
    expect(hasResponseEvidence(model, "CG 160", "quero a cg 160", { perguntaAtual: false })).toBe(true);
  });

  it("numbers must appear in text; years range from 1950 to 2100", () => {
    expect(hasResponseEvidence(yearLocal, "125", "tenho uma Honda CG 125", { perguntaAtual: true })).toBe(false);
    expect(hasResponseEvidence(yearLocal, "2015", "is 2015", { perguntaAtual: true })).toBe(true);
    expect(hasResponseEvidence(km, "120000", "rodou uns 120 mil", { perguntaAtual: true })).toBe(true);
    expect(hasResponseEvidence(km, "90000", "rodou uns 120 mil", { perguntaAtual: true })).toBe(false);
  });

  it("free text requires asked question or textual grounding", () => {
    expect(hasResponseEvidence(name, "Lia Mendes", "sou a lia mendes", { perguntaAtual: false })).toBe(true);
    expect(hasResponseEvidence(name, "Lia Mendes", "quero financiar", { perguntaAtual: false })).toBe(false);
    expect(hasResponseEvidence(name, "Lia", "Lia", { perguntaAtual: true })).toBe(true);
  });

  it("yes/no outside asked questions must mention subject", () => {
    expect(hasResponseEvidence(cnh, "true", "sim, quero financiar", { perguntaAtual: false })).toBe(false);
    expect(hasResponseEvidence(cnh, "true", "tenho cnh sim", { perguntaAtual: false })).toBe(true);
  });
});

describe("adversarial PR review 2", () => {
  it("datasDoTexto reads dd/mm/yyyy, dd-mm-yyyy, yyyy-mm-dd and written dates", () => {
    expect(datesFromText("nasci em 12/03/1990")).toEqual(["1990-03-12"]);
    expect(datesFromText("12-03-1990")).toEqual(["1990-03-12"]);
    expect(datesFromText("1990-03-12")).toEqual(["1990-03-12"]);
    expect(datesFromText("nasci em 12 de março de 1990")).toEqual(["1990-03-12"]);
  });

  it("grounded dates match the EXACT written date", () => {
    const birth = { key: "nascimento", label: "Nascimento", type: "date" as const };
    expect(hasResponseEvidence(birth, "1985-07-20", "nasci em 12/03/1990", { perguntaAtual: true })).toBe(false);
    expect(hasResponseEvidence(birth, "1990-03-12", "nasci em 12/03/1990", { perguntaAtual: true })).toBe(true);
    expect(hasResponseEvidence(birth, "12/03/1990", "nasci em 12 de março de 1990", { perguntaAtual: false })).toBe(true);
  });

  it("options require whole words; 1–2-letter options must stand alone", () => {
    expect(textMentionsOption("quero ver outras cores", "Outra")).toBe(false);
    expect(textMentionsOption("vou de outra, então", "Outra")).toBe(true);
    expect(textMentionsOption("quero ver a moto grande", "G")).toBe(false);
    expect(textMentionsOption("G", "G")).toBe(true);

    expect(textMentionsOption("quero a moto", "A")).toBe(false);
    expect(textMentionsOption("tem tamanho G e M?", "M")).toBe(false);
    const color = { key: "cor", label: "Color", type: "select" as const, options: ["Outra", "Azul"] };
    expect(classifyInbound(color, "quero ver outras cores").resultado).not.toBe("respondeu");
  });

  it('a down payment of about two thousand is not year 2000', () => {
    const yearLocal2 = { key: "ano", label: "Ano da moto", type: "number" as const };
    expect(hasResponseEvidence(yearLocal2, "2000", "tenho uns 2 mil de entrada", { perguntaAtual: true })).toBe(false);
    expect(classifyInbound(yearLocal2, "uns 2 mil").resultado).not.toBe("respondeu");
    expect(hasResponseEvidence(yearLocal2, "2000", "é uma 2000", { perguntaAtual: true })).toBe(true);
  });
});
