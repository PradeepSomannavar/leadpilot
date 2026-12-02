import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { lerPlanilha } from "@/lib/catalogo/planilha";
import { decodificarCsv } from "@/lib/contacts/csv";

const cp1252 = (text: string) => Buffer.from(text, "latin1");
const bytes = (b: number[]) => Buffer.from(b);


function importValue(buf: Buffer): ReturnType<typeof lerPlanilha> {
  const d = decodificarCsv(buf);
  if ("erro" in d) return { erro: d.erro };
  return lerPlanilha(d.texto);
}

describe("bytes cp1252 do Excel pt-BR", () => {
  it("emphasis on DATA reaches the entire catalog, uncorrupted", () => {

    const r = importValue(cp1252("codigo,produto,preco\nA1,Ação Cônica Ç,5499,00\n"));

    expect("erro" in r).toBe(false);
    if ("erro" in r) return;
    expect(r.produtos).toHaveLength(1);

    expect(r.produtos[0]?.nome).toBe("Ação Cônica Ç");
    expect(r.produtos[0]?.nome).not.toContain("�");
  });

  it("accent in the HEADER stops rejecting the file", () => {

    const r = importValue(cp1252("Código;Produto;Preço;Marca\nIP15;iPhone 15;R$ 5.499,00;Apple\n"));

    expect("erro" in r).toBe(false);
    if ("erro" in r) return;
    expect(r.produtos).toHaveLength(1);
    expect(r.produtos[0]?.preco_cents).toBe(549900);
    expect(r.produtos[0]?.codigo).toBe("IP15");
    expect(r.colunasIgnoradas).toEqual([]);
  });

  it("the accent also survives in what is NOT the name", () => {
    const r = importValue(cp1252("nome,preco,marca,categoria\nFone,199,Genérico,Áudio\n"));

    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos[0]?.marca).toBe("Genérico");
    expect(r.produtos[0]?.categoria).toBe("Áudio");
  });
});

describe("what is not text is REFUSED, never guessed", () => {
  it("binary file renamed to .csv becomes file error", () => {
    const r = decodificarCsv(bytes([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00, 0xe7, 0x9c, 0xff]));

    expect("erro" in r).toBe(true);
    if (!("erro" in r)) return;
    expect(r.erro).toContain("CSV UTF-8");
  });

  it("tab, CR and LF remain text", () => {

    const r = decodificarCsv(cp1252("nome\tpreço\r\nCafé\t9,90\r\n"));

    if ("erro" in r) throw new Error(r.erro);
    expect(r.texto).toBe("nome\tpreço\r\nCafé\t9,90\r\n");
  });
});

describe("the file that was already correct does not change", () => {
  it("UTF-8 remains UTF-8", () => {
    const r = importValue(Buffer.from("nome,preco\nAção Cônica Ç,5499,00\n", "utf8"));

    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos[0]?.nome).toBe("Ação Cônica Ç");
  });

  it("UTF-8 BOM does not become a ghost column", () => {
    const r = importValue(Buffer.from("﻿nome,preco\nCafé,9,90\n", "utf8"));

    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos).toHaveLength(1);
    expect(r.produtos[0]?.nome).toBe("Café");
  });
});

describe("import routes decode by BYTES", () => {
  const ROUTES = [
    "app/api/v1/products/import/route.ts",
    "app/api/v1/contacts/import/route.ts",
  ] as const;


  const withoutComments = (source: string) =>
    source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

  it.each(ROUTES)("%s does not read upload with .text()", (route) => {
    const code = withoutComments(readFileSync(join(process.cwd(), route), "utf8"));



    expect(code.includes("decodificarCsv(")).toBe(true);

    expect(/\b(arquivo|file)\.text\(\)/.test(code)).toBe(false);
  });

  it("the guard sees the call when it exists (positive control)", () => {


    const withDefect = "const t = await file.text();\n// decodificarCsv(bytes)\n";

    expect(/\b(arquivo|file)\.text\(\)/.test(withoutComments(withDefect))).toBe(true);
    expect(withoutComments(withDefect).includes("decodificarCsv(")).toBe(false);
  });
});

describe("one bad byte does not doom the entire file", () => {
  const cemRows = Array.from({ length: 100 }, (_, i) => `Ação Cônica nº ${i + 1}`).join("\n");

  it("UTF-8 with ONE invalid byte continues to be read as UTF-8", () => {
    const limpo = Buffer.from(cemRows, "utf8");
    const medium = Math.floor(limpo.length / 2);
    const sujo = Buffer.concat([limpo.subarray(0, medium), Buffer.from([0x92]), limpo.subarray(medium)]);

    const r = decodificarCsv(new Uint8Array(sujo));
    const text = "texto" in r ? r.texto : "";
    expect(
      (text.match(/Ação/g) ?? []).length,
      "um byte solto derrubou o arquivo inteiro para windows-1252 — a decisão " +
        "por arquivo voltou a ser tomada sobre um sinal por byte",
    ).toBeGreaterThanOrEqual(99);
    expect((text.match(/AÃ§/g) ?? []).length, "mojibake em massa").toBe(0);
  });

  it("real latin-1 CONTINUES to be detected — the “don’t do X” pair", () => {


    const latin = Buffer.from(cemRows, "latin1");
    const r = decodificarCsv(new Uint8Array(latin));
    const text = "texto" in r ? r.texto : "";
    expect(
      (text.match(/Ação/g) ?? []).length,
      "latin-1 puro deixou de ser detectado — o conserto original foi desfeito",
    ).toBeGreaterThanOrEqual(99);
  });

  it("density separates the two causes by orders of magnitude — why the number", () => {
    const account = (b: Buffer) => {
      const d = new TextDecoder("utf-8").decode(b);
      const n = (d.match(/\uFFFD/g) ?? []).length;
      return n === 0 ? Infinity : b.byteLength / n;
    };
    const limpo = Buffer.from(cemRows, "utf8");
    const medium = Math.floor(limpo.length / 2);
    const sujo = Buffer.concat([limpo.subarray(0, medium), Buffer.from([0x92]), limpo.subarray(medium)]);

    expect(account(Buffer.from(cemRows, "latin1")), "latin-1 real ficou esparso demais").toBeLessThan(50);
    expect(account(sujo), "um byte ruim ficou denso demais").toBeGreaterThan(500);
  });
});
