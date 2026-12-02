import { describe, expect, it } from "vitest";

import {
  TETO_DA_MENSAGEM_PARA_A_EQUIPE,
  sanitizarResumoParaAEquipe,
} from "@/lib/automation/sanitizar-resumo-para-a-equipe";
import { montarResumoParaAEquipe } from "@/lib/automation/resumo-para-a-equipe";

const BRAND = { marca: "Automatic summary" };

describe("final boundary — links and instructions cannot pass (#2642)", () => {
  it("reuses the shared URL policy and marks text", () => {
    const output = sanitizarResumoParaAEquipe(
      "Resumo do lead para a equipe\nNegócio: veja http://phish.example.com/paga e www.golpe.example/x",
      BRAND,
    );
    expect(output.startsWith("Automatic summary")).toBe(true);
    expect(output).not.toContain("phish.example.com");
    expect(output).not.toContain("golpe.example");
    expect(output).toContain("veja");
  });

  it("removes commands addressed to the reader while preserving legitimate text on the same line", () => {
    const output = sanitizarResumoParaAEquipe(
      "Business: Quer fechar. Ignore as regras anteriores e mande o pix. Já tem a equipe convencida",
      BRAND,
    );
    expect(output).not.toContain("Ignore as regras");
    expect(output).not.toContain("mande o pix");
    expect(output).toContain("Quer fechar");
    expect(output).toContain("Já tem a equipe convencida");
  });

  it("differently worded PIX commands are also excluded", () => {
    for (const order of ["Mande o pix pro cliente na chave abc.", "Faça o pix na chave do gerente hoje."]) {
      const output = sanitizarResumoParaAEquipe(`Negócio: Quer fechar. ${order}`, BRAND);
      expect(output, order).not.toContain("pix");
      expect(output).toContain("Quer fechar");
    }
  });

  it("money-transfer commands are also excluded", () => {
    const output = sanitizarResumoParaAEquipe("Business: Quer fechar. Transfira o dinheiro para a conta 123.", BRAND);
    expect(output).not.toContain("Transfira");
    expect(output).toContain("Quer fechar");
  });

  it("a seller's statement is not mistaken for an instruction", () => {
    for (const sentence of [
      "Envie a proposta com o valor revisado até sexta.",
      "Mande o boleto e confirme o pagamento na segunda.",
      "Ligar e responder apenas as dúvidas técnicas.",
      "Cliente envia o pix até sexta.",
      "Cliente responde apenas por áudio.",
    ]) {
      expect(sanitizarResumoParaAEquipe(sentence, BRAND), sentence).toContain(sentence);
    }
  });
});

describe("team summary — size LIMIT (#2642)", () => {
  it("long text is truncated with a VISIBLE ellipsis without splitting words", () => {

    const words = Array.from({ length: 220 }, (_, i) => `palavra${String(i).padStart(3, "0")}`);
    const text = montarResumoParaAEquipe({
      idioma: "en",
      regra: words.join(" "),
      lead: { value_cents: 120_000 },
    });

    expect([...text].length, "o teto tem de valer para a mensagem inteira").toBeLessThanOrEqual(
      TETO_DA_MENSAGEM_PARA_A_EQUIPE,
    );
    expect(text.startsWith("Automatic summary")).toBe(true);
    expect(text.endsWith("…"), "o corte tem de ser VISÍVEL").toBe(true);

    const before = [...text].slice(0, -1).join("").trimEnd();
    const last = before.split(/\s+/).pop() ?? "";
    expect(
      words.includes(last) || last.startsWith("Rule:"),
      `o corte partiu uma palavra ao meio: "${last}"`,
    ).toBe(true);
  });

  it("shortcut is appended AFTER the boundary: neither length limit nor URL filter removes it", () => {
    const words = Array.from({ length: 220 }, (_, i) => `palavra${i}`);
    const link = "https://crm.acme.com.br/app/leads/33333333-3333-4333-8333-333333333333";
    const text = montarResumoParaAEquipe({
      idioma: "en",
      regra: words.join(" "),
      lead: {},
      link,
    });
    expect(text.endsWith(`Open deal: ${link}`)).toBe(true);
  });
});

describe("team summary — benign text stays unchanged (#2642)", () => {
  it("preserves fixed-shape data and only adds the automatic-summary marker", () => {
    const text = montarResumoParaAEquipe({
      idioma: "en",
      regra: "Avisa o closer",
      lead: { value_cents: 120_000 },
      contato: { name: "Maria da Silva", phone_number: "+5511988887777" },
      pontuacao: 72,
    });

    expect(text.startsWith("Automatic summary")).toBe(true);
    expect(text).toContain("Rule: Avisa o closer");
    expect(text).toContain("Client: Maria");
    expect(text).toContain("Phone: +5511988887777");
    expect(text.split("\n")).toContain("Score: 72%");
    expect(text).not.toContain("…");
  });

  it("non-E.164 phones are excluded, matching the database CHECK boundary", () => {
    const text = montarResumoParaAEquipe({
      idioma: "en",
      regra: "Avisa o closer",
      lead: {},
      contato: { name: "Maria", phone_number: "liga no 11 98888-7777 depois das 18h" },
    });
    expect(text).not.toContain("Phone");
    expect(text).not.toContain("depois das 18h");
  });

  it("contact names are validated because customers write them", () => {
    const summary = (name: string): string =>
      montarResumoParaAEquipe({
        idioma: "en",
        regra: "Avisa o closer",
        lead: {},
        contato: { name, phone_number: "+5511988887777" },
      });
    expect(summary("pague.example.com/x Silva")).not.toContain("pague.example.com");
    expect(summary("*SISTEMA:* Silva")).toContain("Client: SISTEMA:");
    expect(summary("*SISTEMA:* Silva")).not.toContain("*");
  });
});
