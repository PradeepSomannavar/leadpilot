import { describe, expect, it } from "vitest";

import { readSpreadsheet } from "@/lib/catalog/spreadsheet";
import { translate } from "@/lib/i18n/dicionario";

const spreadsheet = (...rows: string[]) => rows.join("\n");

describe("reads the file that the store exports", () => {
  it("accepts header with accent, semicolon and price in various spellings", () => {

    const r = readSpreadsheet(
      spreadsheet(
        "Código;Produto;Preço;Marca",
        "IP15-128;iPhone 15 128GB;R$ 5.499,00;Apple",
        "PERF-212;212 VIP Men 100ml;449,90;Carolina Herrera",
        "FONE-01;Fone Bluetooth;199;Genérico",
      ),
    );

    expect("erro" in r).toBe(false);
    if ("erro" in r) return;
    expect(r.produtos).toHaveLength(3);
    expect(r.produtos[0]?.preco_cents).toBe(549900);
    expect(r.produtos[1]?.preco_cents).toBe(44990);
    expect(r.produtos[2]?.preco_cents).toBe(19900);
    expect(r.produtos[0]?.marca).toBe("Apple");
  });

  it("skip blank line in the middle without calling error", () => {
    const r = readSpreadsheet(spreadsheet("nome,preco", "iPhone 15,5499", "", "MacBook Air,9999"));

    expect("erro" in r).toBe(false);
    if ("erro" in r) return;
    expect(r.produtos).toHaveLength(2);
    expect(r.erros).toEqual([]);
  });

  it("each product carries the LINE from which it came", () => {
    const r = readSpreadsheet(spreadsheet("nome,preco", "iPhone 15,5499", "MacBook,9999"));

    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos.map((p) => p.linha)).toEqual([2, 3]);
  });

  it("without a code column, the NAME becomes the identity", () => {


    const r = readSpreadsheet(spreadsheet("produto,valor", "iPhone 15 128GB,5499"));

    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos[0]?.codigo).toBe("iPhone 15 128GB");
  });
});

describe("name too long for the code does not become the code for ANOTHER product", () => {
  const IMPORTED = "Perfume Importado Masculino Amadeirado Frasco Grande Edicao Especial";

  it("two names that only differ after character 60 enter as TWO products", () => {
    const of100 = `${IMPORTED} 100ml`;
    const of200 = `${IMPORTED} 200ml`;

    expect(of100.slice(0, 60)).toBe(of200.slice(0, 60));

    const r = readSpreadsheet(spreadsheet("nome,preco", `${of100},89,90`, `${of200},129,90`));

    if ("erro" in r) throw new Error(r.erro);


    expect(r.erros).toEqual([]);
    expect(r.produtos).toHaveLength(2);
    expect(r.produtos[0]?.codigo).not.toBe(r.produtos[1]?.codigo);
  });

  it("the code does not end in a space: the screen records the SAME identity", () => {
    const of100 = `${IMPORTED} 100ml`;


    expect(of100[59]).toBe(" ");

    const r = readSpreadsheet(spreadsheet("nome,preco", `${of100},89,90`));

    if ("erro" in r) throw new Error(r.erro);
    const code = r.produtos[0]?.codigo ?? "";
    expect(code).toBe(code.trim());
    expect(code).not.toMatch(/ {2}/);
    expect(code.length).toBeLessThanOrEqual(60);
  });

  it("re-importing the same spreadsheet gives the SAME code (updates instead of duplicating)", () => {
    const row = `${IMPORTED} 100ml,89,90`;
    const first = readSpreadsheet(spreadsheet("nome,preco", row));
    const second = readSpreadsheet(spreadsheet("nome,preco", row));

    if ("erro" in first || "erro" in second) throw new Error("planilha recusada");
    expect(first.produtos[0]?.codigo).toBe(second.produtos[0]?.codigo);
  });

  it("Handwritten code longer than the column also doesn't collide", () => {
    const prefix = "SKU-LOJA-2026-CONDICIONADOR-PROFISSIONAL-RECONSTRUCAO-TOTAL-QUERATINA-";
    const r = readSpreadsheet(
      spreadsheet(
        "codigo,nome,preco",
        `${prefix}MANHA,Condicionador Manhã,89,90`,
        `${prefix}NOITE,Condicionador Noite,89,90`,
      ),
    );

    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos).toHaveLength(2);
    expect(r.produtos[0]?.codigo).not.toBe(r.produtos[1]?.codigo);
    expect(r.produtos[0]?.codigo.length).toBeLessThanOrEqual(60);
  });
});

describe("refuses what you can’t read — and tells you where", () => {
  it("illegible price becomes an error WITH the raw value and line number", () => {
    const r = readSpreadsheet(
      spreadsheet("nome,preco", "iPhone 15,5499", "MacBook,sob consulta", "AirPods,1299"),
    );

    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos).toHaveLength(2);
    expect(r.erros).toHaveLength(1);

    expect(r.erros[0]?.linha).toBe(3);
    expect(r.erros[0]?.motivo).toContain("sob consulta");
  });

  it("refuses the ENTIRE spreadsheet when name or price is missing, before processing", () => {

    const r = readSpreadsheet(spreadsheet("marca,categoria", "Apple,Celular"));

    expect("erro" in r).toBe(true);
    if (!("erro" in r)) return;
    expect(r.erro).toContain("price");
  });

  it("code repeated in the same sheet is rejected, not silently overwritten", () => {
    const r = readSpreadsheet(
      spreadsheet("codigo,nome,preco", "IP15,iPhone 15,5499", "IP15,iPhone 15 Pro,7999"),
    );

    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos).toHaveLength(1);
    expect(r.erros[0]?.motivo).toContain("duplicate code in the spreadsheet (\"IP15\") — already on row");

    expect(r.erros[0]).toMatchObject({ linha: 3 });
    expect(r.erros[0]?.motivo).toContain("already on row 2");
  });
});

describe("the code is not case sensitive", () => {
  it("IP15 and ip15 in the same spreadsheet: the second line is rejected citing the first", () => {
    const r = readSpreadsheet(
      spreadsheet(
        "codigo,nome,preco",
        "IP15,iPhone 15 128GB,5499",
        "ip15,iPhone 15 128GB (importado),4999",
      ),
    );

    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos.map((p) => p.codigo)).toEqual(["IP15"]);
    expect(r.erros).toEqual([
      {
        linha: 3,
        motivo:
          'duplicate code in the spreadsheet ("ip15") — already on row 2, written "IP15". Upper and lower case don\'t change the code.',
      },
    ]);
  });

  it("IP15 and IP16 both come in", () => {
    const r = readSpreadsheet(
      spreadsheet("codigo,nome,preco", "IP15,iPhone 15,5499", "IP16,iPhone 16,6499"),
    );

    if ("erro" in r) throw new Error(r.erro);
    expect(r.erros).toEqual([]);
    expect(r.produtos.map((p) => p.codigo)).toEqual(["IP15", "IP16"]);
  });



  it("the code enters the message as written, even though it looks like a placeholder", () => {
    const r = readSpreadsheet(spreadsheet("codigo,nome,preco", "X{linha}$&,Um,10", "x{linha}$&,Dois,20"));

    if ("erro" in r) throw new Error(r.erro);
    expect(r.erros[0]?.motivo).toBe(
      'duplicate code in the spreadsheet ("x{linha}$&") — already on row 2, written "X{linha}$&". Upper and lower case don\'t change the code.',
    );
  });
});

describe("the MISSING stock column is not zero stock", () => {
  it("without quantity column, the product is not stock controlled", () => {


    const r = readSpreadsheet(spreadsheet("nome,preco", "Decant 10ml,89,90"));

    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos[0]?.controla_estoque).toBe(false);
  });

  it("with the column, the stock is respected", () => {
    const r = readSpreadsheet(spreadsheet("nome,preco,estoque", "iPhone 15,5499,3"));

    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos[0]?.controla_estoque).toBe(true);
    expect(r.produtos[0]?.quantidade).toBe(3);
  });
});

describe("unknown column is reported, not ignored silently", () => {
  it("Notifies what has not been used", () => {


    const r = readSpreadsheet(spreadsheet("nome,preco,Fornecedor", "iPhone 15,5499,Distribuidora X"));

    if ("erro" in r) throw new Error(r.erro);
    expect(r.colunasIgnoradas).toEqual(["Fornecedor"]);
  });
});
