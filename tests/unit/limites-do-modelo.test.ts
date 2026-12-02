import { describe, expect, it } from "vitest";

import {
  LIMITES_DO_MODELO,
  numerosDoCorpo,
  problemasDoModelo,
  textoDoProblema,
  variaveisSemExemplo,
} from "@/lib/channels/limites-do-modelo";

const t = (text: string) => text;

describe("the limits of the model, with the declared source", () => {
  it("body 1024, header and footer 60, button 25 — the platform numbers", () => {
    expect(LIMITES_DO_MODELO).toEqual({
      corpo: 1024,
      cabecalhoTexto: 60,
      rodape: 60,
      textoDoBotao: 25,
      urlDoBotao: 2000,
      botoes: 10,
      imagemDoCabecalho: 5 * 1024 * 1024,
    });
  });

  it("at the EXACT limit there is no excess — the border is inclusive", () => {
    expect(
      problemasDoModelo({
        corpo: "a".repeat(1024),
        cabecalhoTexto: "b".repeat(60),
        rodape: "c".repeat(60),
        botoes: [{ texto: "d".repeat(25), url: `https://x.test/${"e".repeat(2000 - 15)}` }],
      }),
    ).toEqual([]);
  });

  it("one character beyond becomes ONE line, with the guilty field and the excess", () => {
    expect(problemasDoModelo({ corpo: "a".repeat(1025) })).toEqual([
      { campo: "corpo", atual: 1025, limite: 1024, excesso: 1 },
    ]);
  });

  it("header, footer and button text have their own culprit", () => {
    const problems = problemasDoModelo({
      cabecalhoTexto: "a".repeat(61),
      rodape: "b".repeat(62),
      botoes: [{ texto: "ok" }, { texto: "c".repeat(30) }],
    });
    expect(problems).toContainEqual({ campo: "cabecalhoTexto", atual: 61, limite: 60, excesso: 1 });
    expect(problems).toContainEqual({ campo: "rodape", atual: 62, limite: 60, excesso: 2 });


    expect(problems).toContainEqual({
      campo: "textoDoBotao",
      atual: 30,
      limite: 25,
      excesso: 5,
      botao: 2,
    });
  });

  it("Long URL and too many buttons are also declared excess", () => {
    const onze = Array.from({ length: 11 }, () => ({ texto: "ok" }));
    expect(problemasDoModelo({ botoes: onze })).toContainEqual({
      campo: "botoes",
      atual: 11,
      limite: 10,
      excesso: 1,
    });
    expect(problemasDoModelo({ botoes: [{ texto: "ok", url: `https://x.test/${"a".repeat(2000)}` }] })).toContainEqual(
      { campo: "urlDoBotao", atual: 2015, limite: 2000, excesso: 15, botao: 1 },
    );
  });

  it("header image: 5 MB is the ceiling", () => {
    expect(problemasDoModelo({ cabecalhoImagemBytes: 5 * 1024 * 1024 })).toEqual([]);
    expect(problemasDoModelo({ cabecalhoImagemBytes: 5 * 1024 * 1024 + 1 })).toEqual([
      { campo: "imagemDoCabecalho", atual: 5 * 1024 * 1024 + 1, limite: 5 * 1024 * 1024, excesso: 1 },
    ]);
  });
});

describe("body variables require example", () => {
  it("counts the DISTINCT variables, by the highest index", () => {
    expect(numerosDoCorpo("")).toEqual([]);
    expect(numerosDoCorpo("Oi {{1}}, oi de novo {{1}}")).toEqual([1]);
    expect(numerosDoCorpo("Oi {{1}} e {{2}}")).toEqual([1, 2]);
  });

  it("variable without example is indicated by NUMBER", () => {
    expect(variaveisSemExemplo("Olá {{1}}, pedido {{2}}", ["Ana"])).toEqual([2]);
    expect(problemasDoModelo({ corpo: "Olá {{1}}, pedido {{2}}", exemplos: ["Ana"] })).toEqual([
      { campo: "exemploDaVariavel", atual: 0, limite: 1, excesso: 1, variavel: 2 },
    ]);
  });

  it("blank sample counts as missing — review rejects empty sample", () => {
    expect(variaveisSemExemplo("Olá {{1}} e {{2}}", ["Ana", "   "])).toEqual([2]);
    expect(variaveisSemExemplo("Olá {{1}} e {{2}}", ["Ana", ""])).toEqual([2]);
  });

  it("without any example, they are all missing", () => {
    expect(variaveisSemExemplo("Olá {{1}} e {{2}}", [])).toEqual([1, 2]);
    expect(variaveisSemExemplo("Olá {{1}} e {{2}}", undefined)).toEqual([1, 2]);
  });

  it("the variable SKIPED is pointed out — {{1}} and {{3}} leaves 2 unsampled", () => {
    expect(variaveisSemExemplo("Olá {{1}} e {{3}}", ["Ana", "", "Carlos"])).toEqual([2]);
  });

  it("text without variable does not ask for example", () => {
    expect(variaveisSemExemplo("Só texto", [])).toEqual([]);
  });
});

describe("the message says WHICH field and WHICH number", () => {
  it("names the excess field, with the current and the limit", () => {
    const text = textoDoProblema({ campo: "corpo", atual: 1500, limite: 1024, excesso: 476 }, t);
    expect(text).toContain("body");
    expect(text).toContain("1500");
    expect(text).toContain("1024");
  });

  it("on the button, it says the button number", () => {
    const text = textoDoProblema(
      { campo: "textoDoBotao", atual: 30, limite: 25, excesso: 5, botao: 2 },
      t,
    );
    expect(text).toContain("2");
    expect(text).toContain("25");
  });

  it("in the variable, says the variable number", () => {
    const text = textoDoProblema(
      { campo: "exemploDaVariavel", atual: 0, limite: 1, excesso: 1, variavel: 3 },
      t,
    );
    expect(text).toContain("3");
    expect(text.toLowerCase()).toContain("no example");
  });

  it("the translation received is the one that comes out — the key is the Portuguese text", () => {
    const spanish = (key: string) => `ES:${key}`;
    expect(textoDoProblema({ campo: "corpo", atual: 2, limite: 1, excesso: 1 }, spanish)).toContain("ES:");
  });
});
