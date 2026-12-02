import { describe, expect, it } from "vitest";

import {
  classificarInbound,
  detectarDesvio,
  ehAcenoOuSilencio,
  normalizarValorDoCampo,
  perguntaSaiuNosTextos,
  valorBateComTipo,
  type CampoPendenteParaCaptura,
  datasDoTexto,
  respostaTemLastro,
  textoCitaAOpcao,
} from "./captura-do-fluxo";

const field = (
  type: CampoPendenteParaCaptura["type"],
  extra: Partial<CampoPendenteParaCaptura> = {},
): CampoPendenteParaCaptura => ({ key: "campo", label: "Field", type, ...extra });

describe("normalizarValorDoCampo", () => {
  it("normalizes Brazilian dates to YYYY-MM-DD", () => {
    const r = normalizarValorDoCampo(
      field("date", { key: "nascimento", label: "Date of birth" }),
      "nasci em 10/05/1990",
      { exigirContexto: false },
    );
    expect(r).toEqual({ key: "nascimento", valor: "1990-05-10", bruto: "nasci em 10/05/1990" });
  });

  it("normalizes ISO dates", () => {
    const r = normalizarValorDoCampo(field("date"), "1990-05-10", { exigirContexto: false });
    expect(r?.valor).toBe("1990-05-10");
  });

  it("year-like numbers require plausible ranges", () => {
    const c = field("number", { key: "ano", label: "Ano da moto" });
    expect(normalizarValorDoCampo(c, "2020", { exigirContexto: false })?.valor).toBe("2020");
    expect(normalizarValorDoCampo(c, "24", { exigirContexto: false })).toBeNull();
  });

  it("numbers understand mil", () => {
    const c = field("number", { key: "km", label: "Km rodados" });
    expect(normalizarValorDoCampo(c, "rodei 50 mil", { exigirContexto: false })?.valor).toBe("50000");
  });

  it("booleans capture short yes/no", () => {
    const c = field("boolean", { key: "cnh", label: "CNH" });
    expect(normalizarValorDoCampo(c, "tenho cnh", { exigirContexto: false })?.valor).toBe("true");
    expect(normalizarValorDoCampo(c, "não tenho cnh", { exigirContexto: false })?.valor).toBe("false");
  });

  it("booleans do NOT capture long contextless messages", () => {
    const c = field("boolean", { key: "cnh", label: "CNH" });
    expect(
      normalizarValorDoCampo(c, "tenho interesse em uma moto", { exigirContexto: false }),
    ).toBeNull();
  });

  it("booleans reject tenho interesse even with weak context (2026-09-18 case)", () => {
    const c = field("boolean", { key: "cnh", label: "CNH" });
    expect(
      normalizarValorDoCampo(c, "tenho interesse em comprar uma moto", { exigirContexto: false }),
    ).toBeNull();

    expect(normalizarValorDoCampo(c, "tenho cnh", { exigirContexto: false })?.valor).toBe("true");
  });

  it("selects matching options", () => {
    const c = field("select", {
      key: "pagamento",
      label: "Payment method",
      options: ["Financiamento", "À vista"],
    });
    expect(normalizarValorDoCampo(c, "quero financiamento", { exigirContexto: false })?.valor).toBe(
      "Financiamento",
    );
  });

  it("regex never captures free text", () => {
    expect(normalizarValorDoCampo(field("text"), "São Paulo", { exigirContexto: false })).toBeNull();
  });
});

describe("classificarInbound", () => {
  it("matching rules produce respondeu", () => {
    const r = classificarInbound(field("boolean", { key: "cnh", label: "CNH" }), "tenho cnh");
    expect(r.resultado).toBe("respondeu");
  });

  it("customer questions about other subjects produce desviou", () => {
    const r = classificarInbound(field("text", { key: "nome", label: "Name" }), "quanto custa a moto?");
    expect(r.resultado).toBe("desviou");
  });

  it("short acknowledgments produce ignorou", () => {
    expect(classificarInbound(field("text", { key: "nome", label: "Name" }), "ok").resultado).toBe(
      "ignorou",
    );
    expect(classificarInbound(field("text", { key: "nome", label: "Name" }), "👍").resultado).toBe(
      "ignorou",
    );
  });

  it("substantive unmatched text produces nao_identificado", () => {
    expect(
      classificarInbound(field("text", { key: "cidade", label: "City" }), "moro em Campinas").resultado,
    ).toBe("nao_identificado");
  });
});

describe("detectarDesvio / ehAcenoOuSilencio", () => {
  it("detects questions and requests", () => {
    expect(detectarDesvio("vocês aceitam troca?")).toBe(true);
    expect(detectarDesvio("quero ver o catálogo")).toBe(true);
    expect(detectarDesvio("moro em Campinas")).toBe(false);
  });

  it("acknowledgments include empty text and emoji", () => {
    expect(ehAcenoOuSilencio("")).toBe(true);
    expect(ehAcenoOuSilencio("🎉🎉")).toBe(true);
    expect(ehAcenoOuSilencio("blz")).toBe(true);
    expect(ehAcenoOuSilencio("moro em Campinas")).toBe(false);
  });
});

describe("perguntaSaiuNosTextos", () => {
  it("recognizes paraphrased questions", () => {
    const question = "Qual é o ano da moto?";
    expect(perguntaSaiuNosTextos(question, ["Sobre a moto, me diz o ano dela?"])).toBe(true);
  });

  it("does not recognize unasked questions", () => {
    expect(perguntaSaiuNosTextos("Qual é o ano da moto?", ["Ótimo, temos várias opções!"])).toBe(false);
  });
});

describe("valorBateComTipo — model flow_collect respects types", () => {
  it("number rejects ok and accepts numbers instead of inventing troca_ano", () => {
    const year = field("number", { key: "troca_ano", label: "Ano" });
    expect(valorBateComTipo(year, "ok")).toBe(false);
    expect(valorBateComTipo(year, "2019")).toBe(true);
    expect(valorBateComTipo(year, "120.000")).toBe(true);
  });

  it("boolean rejects free text and accepts yes/no", () => {
    const doc = field("boolean", { key: "doc", label: "Documentação" });
    expect(valorBateComTipo(doc, "mais ou menos")).toBe(false);
    expect(valorBateComTipo(doc, "sim")).toBe(true);
    expect(valorBateComTipo(doc, "true")).toBe(true);
  });

  it("select rejects unlisted values", () => {
    const c = field("select", { key: "cor", label: "Color", options: ["Azul", "Vermelha"] });
    expect(valorBateComTipo(c, "verde")).toBe(false);
    expect(valorBateComTipo(c, "azul")).toBe(true);
  });

  it("text accepts any nonempty value", () => {
    const t = field("text", { key: "obs", label: "Note" });
    expect(valorBateComTipo(t, "qualquer coisa")).toBe(true);
    expect(valorBateComTipo(t, "")).toBe(false);
  });
});

describe("CPF type — proof finding 7 (#1130)", () => {
  const cpf = { key: "cpf", label: "CPF", type: "cpf" as const };

  it("valid CPF with optional punctuation becomes digits only", () => {
    expect(classificarInbound(cpf, "529.982.247-25")).toEqual({
      resultado: "respondeu",
      captura: { key: "cpf", valor: "52998224725", bruto: "529.982.247-25" },
    });
    expect(classificarInbound(cpf, "meu cpf 52998224725").resultado).toBe("respondeu");
  });

  it("invalid check digits are NOT answers; question remains", () => {
    expect(classificarInbound(cpf, "123.456.789-00").resultado).not.toBe("respondeu");
    expect(valorBateComTipo(cpf, "12345678900")).toBe(false);
    expect(valorBateComTipo(cpf, "52998224725")).toBe(true);
  });
});

describe("respostaTemLastro", () => {
  const yearLocal = { key: "ano_troca", label: "Ano da moto", type: "number" as const };
  const km = { key: "km", label: "Quilometragem", type: "number" as const };
  const model = { key: "modelo", label: "Model", type: "select" as const, options: ["CG 160", "Other"] };
  const name = { key: "nome", label: "Full name", type: "text" as const };
  const cnh = { key: "cnh", label: "Tem CNH", type: "boolean" as const };

  it("selected options must appear in text", () => {
    expect(respostaTemLastro(model, "Other", "moto de uns 15 mil", { perguntaAtual: true })).toBe(false);
    expect(respostaTemLastro(model, "CG 160", "quero a cg 160", { perguntaAtual: false })).toBe(true);
  });

  it("numbers must appear in text; years range from 1950 to 2100", () => {
    expect(respostaTemLastro(yearLocal, "125", "tenho uma Honda CG 125", { perguntaAtual: true })).toBe(false);
    expect(respostaTemLastro(yearLocal, "2015", "is 2015", { perguntaAtual: true })).toBe(true);
    expect(respostaTemLastro(km, "120000", "rodou uns 120 mil", { perguntaAtual: true })).toBe(true);
    expect(respostaTemLastro(km, "90000", "rodou uns 120 mil", { perguntaAtual: true })).toBe(false);
  });

  it("free text requires asked question or textual grounding", () => {
    expect(respostaTemLastro(name, "Lia Mendes", "sou a lia mendes", { perguntaAtual: false })).toBe(true);
    expect(respostaTemLastro(name, "Lia Mendes", "quero financiar", { perguntaAtual: false })).toBe(false);
    expect(respostaTemLastro(name, "Lia", "Lia", { perguntaAtual: true })).toBe(true);
  });

  it("yes/no outside asked questions must mention subject", () => {
    expect(respostaTemLastro(cnh, "true", "sim, quero financiar", { perguntaAtual: false })).toBe(false);
    expect(respostaTemLastro(cnh, "true", "tenho cnh sim", { perguntaAtual: false })).toBe(true);
  });
});

describe("adversarial PR review 2", () => {
  it("datasDoTexto reads dd/mm/yyyy, dd-mm-yyyy, yyyy-mm-dd and written dates", () => {
    expect(datasDoTexto("nasci em 12/03/1990")).toEqual(["1990-03-12"]);
    expect(datasDoTexto("12-03-1990")).toEqual(["1990-03-12"]);
    expect(datasDoTexto("1990-03-12")).toEqual(["1990-03-12"]);
    expect(datasDoTexto("nasci em 12 de março de 1990")).toEqual(["1990-03-12"]);
  });

  it("grounded dates match the EXACT written date", () => {
    const birth = { key: "nascimento", label: "Nascimento", type: "date" as const };
    expect(respostaTemLastro(birth, "1985-07-20", "nasci em 12/03/1990", { perguntaAtual: true })).toBe(false);
    expect(respostaTemLastro(birth, "1990-03-12", "nasci em 12/03/1990", { perguntaAtual: true })).toBe(true);
    expect(respostaTemLastro(birth, "12/03/1990", "nasci em 12 de março de 1990", { perguntaAtual: false })).toBe(true);
  });

  it("options require whole words; 1–2-letter options must stand alone", () => {
    expect(textoCitaAOpcao("quero ver outras cores", "Outra")).toBe(false);
    expect(textoCitaAOpcao("vou de outra, então", "Outra")).toBe(true);
    expect(textoCitaAOpcao("quero ver a moto grande", "G")).toBe(false);
    expect(textoCitaAOpcao("G", "G")).toBe(true);

    expect(textoCitaAOpcao("quero a moto", "A")).toBe(false);
    expect(textoCitaAOpcao("tem tamanho G e M?", "M")).toBe(false);
    const color = { key: "cor", label: "Color", type: "select" as const, options: ["Outra", "Azul"] };
    expect(classificarInbound(color, "quero ver outras cores").resultado).not.toBe("respondeu");
  });

  it('a down payment of about two thousand is not year 2000', () => {
    const yearLocal2 = { key: "ano", label: "Ano da moto", type: "number" as const };
    expect(respostaTemLastro(yearLocal2, "2000", "tenho uns 2 mil de entrada", { perguntaAtual: true })).toBe(false);
    expect(classificarInbound(yearLocal2, "uns 2 mil").resultado).not.toBe("respondeu");
    expect(respostaTemLastro(yearLocal2, "2000", "é uma 2000", { perguntaAtual: true })).toBe(true);
  });
});
