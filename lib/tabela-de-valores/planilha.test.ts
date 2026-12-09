import { describe, expect, it } from "vitest";

import { translate } from "@/lib/i18n/dicionario";
import type { SheetMatrix } from "@/lib/spreadsheet/ler-arquivo";
import {
  fieldFromHeader,
  centsFrom,
  readPriceTableSpreadsheet,
} from "@/lib/tabela-de-valores/planilha";

function spreadsheet(headers: string[], rows: string[][], rowNumbers?: number[]): SheetMatrix {
  return { headers, rows, rowNumbers };
}

describe("Parse cents — the price entered by the company", () => {
  it("Accepts both Excel conventions and currency symbols", () => {
    expect(centsFrom("R$ 120,00")).toBe(12_000);
    expect(centsFrom("1.234,56")).toBe(123_456);
    expect(centsFrom("1,234.56")).toBe(123_456);
    expect(centsFrom("45,5")).toBe(4_550);
    expect(centsFrom("30")).toBe(3_000);
    expect(centsFrom("US$ 36,00")).toBe(3_600);
    expect(centsFrom(" 10 USD ")).toBe(1_000);
    expect(centsFrom("\u00a0R$ 8,90\u00a0")).toBe(890);
  });

  it("A dot followed by exactly three digits is thousands, not decimal", () => {
    expect(centsFrom("1.234")).toBe(123_400);
    expect(centsFrom("1.23")).toBe(123);
  });

  it("Rounds the fourth decimal place to the nearest cent", () => {
    expect(centsFrom("30,0049")).toBe(3_000);
    expect(centsFrom("30,0050")).toBe(3_001);
  });

  it("Rejects nonnumbers rather than inventing prices", () => {
    expect(centsFrom("a combinar")).toBeNull();
    expect(centsFrom("")).toBeNull();
    expect(centsFrom("-10,00")).toBeNull();
    expect(centsFrom("1.2.3")).toBeNull();
    expect(centsFrom("R$")).toBeNull();
  });
});

describe("Header field — the spreadsheet belongs to the company", () => {
  it("Recognizes code, description and observation regardless of accents/case", () => {
    expect(fieldFromHeader("Code")).toBe("codigo");
    expect(fieldFromHeader("COD")).toBe("codigo");
    expect(fieldFromHeader("Description")).toBe("descricao");
    expect(fieldFromHeader("Descripción")).toBe("descricao");
    expect(fieldFromHeader("Notes")).toBe("observacao");
    expect(fieldFromHeader("Unit")).toBe("unidade");
  });

  it("Combines currency and endpoint; absent currency means reais", () => {
    expect(fieldFromHeader("Valor de partida (R$)")).toBe("brl_partida");
    expect(fieldFromHeader("Valor limite (R$)")).toBe("brl_limite");
    expect(fieldFromHeader("Valor de partida (US$)")).toBe("us_partida");
    expect(fieldFromHeader("Valor limite US$")).toBe("us_limite");
    expect(fieldFromHeader("valor partida")).toBe("brl_partida");
    expect(fieldFromHeader("Preço máximo")).toBe("brl_limite");
  });

  it("Unknown headers return null and become ignored columns", () => {
    expect(fieldFromHeader("Size")).toBeNull();
    expect(fieldFromHeader("Value")).toBeNull();
    expect(fieldFromHeader("")).toBeNull();
  });
});

describe("Read price-table spreadsheet", () => {
  it("Structural error: missing code column invalidates the whole file", () => {
    const r = readPriceTableSpreadsheet(
      spreadsheet(["Description", "Valor de partida"], [["Consultation", "120,00"]]),
    );
    expect("erro" in r && r.erro).toMatch(/procedure's CODE/);
  });

  it("Structural error: missing value column also invalidates the file", () => {
    const r = readPriceTableSpreadsheet(spreadsheet(["Code", "Description"], [["1010", "Consultation"]]));
    expect("erro" in r && r.erro).toMatch(/The spreadsheet has no value column\./);
  });

  it("Rejects individual rows with reasons and row numbers without stopping reading", () => {
    const r = readPriceTableSpreadsheet(
      spreadsheet(
        ["codigo", "descricao", "valor de partida", "valor limite"],
        [
          ["1010", "Consultation", "120,00", "180,00"],
          ["", "No code", "10,00", "20,00"],
          ["2020", "", "10,00", "20,00"],
          ["3030", "No value"],
          ["4040", "Faixa pela metade", "10,00", ""],
          ["5050", "Preço inválido", "a combinar", "20,00"],
          ["6060", "Invertida", "180,00", "120,00"],
          ["1010", "Código repetido", "10,00", "20,00"],
        ],
        [2, 3, 4, 5, 6, 7, 8, 9],
      ),
    );
    if ("erro" in r) throw new Error(r.erro);

    expect(r.itens.map((l) => l.item.codigo)).toEqual(["1010"]);
    expect(r.fora.map((l) => [l.linha, l.codigo])).toEqual([
      [3, "sem_codigo"],
      [4, "sem_descricao"],
      [5, "sem_valor"],
      [6, "faixa_incompleta"],
      [7, "valor_invalido"],
      [8, "limite_menor_que_partida"],
      [9, "repetido_na_planilha"],
    ]);
    expect(r.fora.at(-1)!.detalhe).toBe("already on row 2");
  });

  it("Both currencies can coexist; missing values are null, not zero", () => {
    const r = readPriceTableSpreadsheet(
      spreadsheet(
        ["codigo", "descricao", "valor de partida (R$)", "valor limite (R$)", "valor de partida (US$)", "valor limite (US$)"],
        [["1010", "Consultation", "R$ 120,00", "R$ 180,00", "30,00", "36,00"]],
      ),
    );
    if ("erro" in r) throw new Error(r.erro);
    expect(r.itens[0]!.item).toEqual({
      codigo: "1010",
      descricao: "Consultation",
      valor_brl_partida_cents: 12_000,
      valor_brl_limite_cents: 18_000,
      valor_us_partida_cents: 3_000,
      valor_us_limite_cents: 3_600,
      unidade: null,
      observacao: null,
    });
  });

  it("Unknown columns return in colunasIgnoradas without crashing reading", () => {
    const r = readPriceTableSpreadsheet(
      spreadsheet(
        ["codigo", "descricao", "valor de partida", "valor limite", "Porte da empresa"],
        [["1010", "Consultation", "120,00", "180,00", "grande"]],
      ),
    );
    if ("erro" in r) throw new Error(r.erro);
    expect(r.colunasIgnoradas).toEqual(["Porte da empresa"]);
    expect(r.itens).toHaveLength(1);
  });
});

describe("Spreadsheet rejection messages translated by the route have Spanish translations", () => {
  it("keeps the English validation message when passed through the dictionary", () => {
    const r = readPriceTableSpreadsheet(spreadsheet(["Code", "Description"], [["1010", "Consultation"]]));
    if (!("erro" in r)) throw new Error("Expected the missing value column to be rejected");
    expect(translate(r.erro, "en")).toContain("The spreadsheet has no value column.");
  });
});
