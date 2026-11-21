import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { lerPlanilha } from "@/lib/catalogo/planilha";
import { decodificarCsv } from "@/lib/contacts/csv";

const cp1252 = (texto: string) => Buffer.from(texto, "latin1");
const bytes = (b: number[]) => Buffer.from(b);

/** O caminho de produção inteiro, sem HTTP: decodifica os bytes, depois lê. */
function importar(buf: Buffer): ReturnType<typeof lerPlanilha> {
  const d = decodificarCsv(buf);
  if ("erro" in d) return { erro: d.erro };
  return lerPlanilha(d.texto);
}

describe("bytes cp1252 do Excel pt-BR", () => {
  it("acento nos DADOS chega ao catálogo inteiro, não corrompido", () => {
    // Era o caso que falhava ABERTO: importava com "A��o C�nica �".
    const r = importar(cp1252("codigo,produto,preco\nA1,Ação Cônica Ç,5499,00\n"));

    expect("erro" in r).toBe(false);
    if ("erro" in r) return;
    expect(r.produtos).toHaveLength(1);
    // Igualdade, não `toMatch`: um sufixo de lixo colado passaria numa busca.
    expect(r.produtos[0]?.nome).toBe("Ação Cônica Ç");
    expect(r.produtos[0]?.nome).not.toContain("�");
  });

  it("acento no CABEÇALHO deixa de recusar o arquivo", () => {
    // Era 422 com a mensagem ilegível — o arquivo inteiro morria na borda.
    const r = importar(cp1252("Código;Produto;Preço;Marca\nIP15;iPhone 15;R$ 5.499,00;Apple\n"));

    expect("erro" in r).toBe(false);
    if ("erro" in r) return;
    expect(r.produtos).toHaveLength(1);
    expect(r.produtos[0]?.preco_cents).toBe(549900);
    expect(r.produtos[0]?.codigo).toBe("IP15");
    expect(r.colunasIgnoradas).toEqual([]);
  });

  it("o acento sobrevive também no que NÃO é o nome", () => {
    const r = importar(cp1252("nome,preco,marca,categoria\nFone,199,Genérico,Áudio\n"));

    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos[0]?.marca).toBe("Genérico");
    expect(r.produtos[0]?.categoria).toBe("Áudio");
  });
});

describe("o que não é texto é RECUSADO, nunca adivinhado", () => {
  it("arquivo binário renomeado para .csv vira erro de arquivo", () => {
    const r = decodificarCsv(bytes([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00, 0xe7, 0x9c, 0xff]));

    expect("erro" in r).toBe(true);
    if (!("erro" in r)) return;
    expect(r.erro).toContain("CSV UTF-8");
  });

  it("tabulação, CR e LF continuam sendo texto", () => {
    // O guarda mira byte de controle, e TAB é delimitador legítimo aqui.
    const r = decodificarCsv(cp1252("nome\tpreço\r\nCafé\t9,90\r\n"));

    if ("erro" in r) throw new Error(r.erro);
    expect(r.texto).toBe("nome\tpreço\r\nCafé\t9,90\r\n");
  });
});

describe("o arquivo que já estava certo não muda", () => {
  it("UTF-8 continua UTF-8", () => {
    const r = importar(Buffer.from("nome,preco\nAção Cônica Ç,5499,00\n", "utf8"));

    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos[0]?.nome).toBe("Ação Cônica Ç");
  });

  it("BOM de UTF-8 não vira coluna fantasma", () => {
    const r = importar(Buffer.from("﻿nome,preco\nCafé,9,90\n", "utf8"));

    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos).toHaveLength(1);
    expect(r.produtos[0]?.nome).toBe("Café");
  });
});

describe("as rotas de importação decodificam pelos BYTES", () => {
  const ROTAS = [
    "app/api/v1/products/import/route.ts",
    "app/api/v1/contacts/import/route.ts",
  ] as const;

  /** Comentário é prosa: um `file.text()` CITADO num comentário não é chamada. */
  const semComentarios = (fonte: string) =>
    fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

  it.each(ROTAS)("%s não lê o upload com .text()", (rota) => {
    const codigo = semComentarios(readFileSync(join(process.cwd(), rota), "utf8"));

    // Booleano em vez do texto inteiro: o diff de um `toContain` sobre um
    // arquivo de 200 linhas enterra o motivo da falha.
    expect(codigo.includes("decodificarCsv(")).toBe(true);
    // `req.text()` de webhook é outra coisa; o que não pode é o ARQUIVO.
    expect(/\b(arquivo|file)\.text\(\)/.test(codigo)).toBe(false);
  });

  it("o guarda enxerga a chamada quando ela existe (controle positivo)", () => {
    // Sem isto, "não achei `file.text()`" poderia ser sonda cega em vez de
    // ausência: a mesma sonda tem de ACHAR num código que a contém.
    const comDefeito = "const t = await file.text();\n// decodificarCsv(bytes)\n";

    expect(/\b(arquivo|file)\.text\(\)/.test(semComentarios(comDefeito))).toBe(true);
    expect(semComentarios(comDefeito).includes("decodificarCsv(")).toBe(false);
  });
});

describe("um byte ruim não condena o arquivo inteiro", () => {
  const cemLinhas = Array.from({ length: 100 }, (_, i) => `Ação Cônica nº ${i + 1}`).join("\n");

  it("UTF-8 com UM byte inválido continua sendo lido como UTF-8", () => {
    const limpo = Buffer.from(cemLinhas, "utf8");
    const meio = Math.floor(limpo.length / 2);
    const sujo = Buffer.concat([limpo.subarray(0, meio), Buffer.from([0x92]), limpo.subarray(meio)]);

    const r = decodificarCsv(new Uint8Array(sujo));
    const texto = "texto" in r ? r.texto : "";
    expect(
      (texto.match(/Ação/g) ?? []).length,
      "um byte solto derrubou o arquivo inteiro para windows-1252 — a decisão " +
        "por arquivo voltou a ser tomada sobre um sinal por byte",
    ).toBeGreaterThanOrEqual(99);
    expect((texto.match(/AÃ§/g) ?? []).length, "mojibake em massa").toBe(0);
  });

  it("latin-1 de verdade CONTINUA sendo detectado — o par do «não faça X»", () => {
    // Sem este caso, "sempre devolva UTF-8" satisfaria o de cima e desfaria o
    // conserto que este arquivo inteiro existe para guardar.
    const latin = Buffer.from(cemLinhas, "latin1");
    const r = decodificarCsv(new Uint8Array(latin));
    const texto = "texto" in r ? r.texto : "";
    expect(
      (texto.match(/Ação/g) ?? []).length,
      "latin-1 puro deixou de ser detectado — o conserto original foi desfeito",
    ).toBeGreaterThanOrEqual(99);
  });

  it("a densidade separa as duas causas por ordens de grandeza — o porquê do número", () => {
    const conta = (b: Buffer) => {
      const d = new TextDecoder("utf-8").decode(b);
      const n = (d.match(/\uFFFD/g) ?? []).length;
      return n === 0 ? Infinity : b.byteLength / n;
    };
    const limpo = Buffer.from(cemLinhas, "utf8");
    const meio = Math.floor(limpo.length / 2);
    const sujo = Buffer.concat([limpo.subarray(0, meio), Buffer.from([0x92]), limpo.subarray(meio)]);

    expect(conta(Buffer.from(cemLinhas, "latin1")), "latin-1 real ficou esparso demais").toBeLessThan(50);
    expect(conta(sujo), "um byte ruim ficou denso demais").toBeGreaterThan(500);
  });
});
