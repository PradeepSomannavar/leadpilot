import { describe, expect, it } from "vitest";

import { CSV_MAX_LINHAS_DE_DADOS, CsvExtractError, extractCsvText } from "@/lib/ai/rag/extractors/csv";

describe("extractCsvText", () => {
  it("converts each line into a 'Column: value' block, separated by blank line", () => {
    const csv = "codigo,nome,preco\n1,Cadeira Gamer,599\n2,Mesa,899";
    expect(extractCsvText(Buffer.from(csv))).toBe(
      "codigo: 1\nnome: Cadeira Gamer\npreco: 599\n\ncodigo: 2\nnome: Mesa\npreco: 899",
    );
  });

  it("accepts semicolons (export pt-BR from Excel)", () => {
    const csv = "nome;cargo\nAna;Gerente";
    expect(extractCsvText(Buffer.from(csv))).toBe("nome: Ana\ncargo: Gerente");
  });

  it("preserves accentuation by decoding windows-1252 when not valid UTF-8", () => {
    const header = Buffer.from("produto,descricao\n", "utf8");

    const row = Buffer.from([0x50, 0x72, 0x6f, 0x6d, 0x6f, 0xe7, 0xe3, 0x6f, 0x2c, 0x78]);
    const buffer = Buffer.concat([header, row]);
    expect(extractCsvText(buffer)).toBe("produto: Promoção\ndescricao: x");
  });

  it("skip empty field and field without column name", () => {
    const csv = "nome,,telefone\nAna,,\nBia,,+5511999998888";
    expect(extractCsvText(Buffer.from(csv))).toBe("nome: Ana\n\nnome: Bia\ntelefone: +5511999998888");
  });

  it("refuses empty file", () => {
    expect(() => extractCsvText(Buffer.from(""))).toThrow(CsvExtractError);
  });

  it("refuses file with header only", () => {
    expect(() => extractCsvText(Buffer.from("nome,telefone"))).toThrow(
      /only has a header/,
    );
  });

  it("refuses when no line has content", () => {
    expect(() => extractCsvText(Buffer.from("nome,telefone\n,\n,"))).toThrow(
      /no row has content to index/,
    );
  });

  it("refuses binary (e.g. .xlsx renamed to .csv) with the message that teaches how to export", () => {
    const binaryXlsx = Buffer.from([0xff, 0xff, 0xff, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
    expect(() => extractCsvText(binaryXlsx)).toThrow(/CSV UTF-8/);
  });

  it("refusal above data row limit", () => {
    const rows = Array.from({ length: CSV_MAX_LINHAS_DE_DADOS + 1 }, (_, i) => `${i}`).join("\n");
    const csv = `id\n${rows}`;
    expect(() => extractCsvText(Buffer.from(csv))).toThrow(
      new RegExp(`limit for knowledge material is ${CSV_MAX_LINHAS_DE_DADOS}`),
    );
  });

  it("accepts exactly the limit of data lines", () => {
    const rows = Array.from({ length: CSV_MAX_LINHAS_DE_DADOS }, (_, i) => `${i}`).join("\n");
    const csv = `id\n${rows}`;
    expect(() => extractCsvText(Buffer.from(csv))).not.toThrow();
  });
});
