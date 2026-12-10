import { describe, expect, it } from "vitest";

import { readSpreadsheet } from "@/lib/catalog/spreadsheet";
import { translate } from "@/lib/i18n/dicionario";

function read(quantity: string, idioma: "en" = "en") {
  const r = readSpreadsheet(`codigo;nome;preco;estoque\nP1;Produto;10;${quantity}\n`, (text) =>
    translate(text, idioma),
  );
  if ("erro" in r) throw new Error(r.erro);
  return r;
}

describe("spreadsheet stock does not invent a quantity", () => {
  it.each([
    "-5",
    "2,5",
    "2.5",
    "1e3",
    "12 unidades",
    "unavailable",
    "1.2.3",
    "1,000.000",
    "2147483648",
    "9".repeat(400),
  ])("reject %s per line instead of writing another number", (text) => {
    const r = read(text);
    expect(r.produtos).toEqual([]);
    expect(r.erros).toEqual([
      {
        linha: 2,
        motivo: `invalid quantity ("${text}") — use a whole number from 0 to 2147483647`,
      },
    ]);
  });

  it.each([
    ["", 0],
    ["0", 0],
    [" 12 ", 12],
    ["0012", 12],
    ["1.000", 1000],
    ["1,000", 1000],
    ["1 000", 1000],
    ["1\u00a0000", 1000],
    ["1.000.000", 1000000],
    ["2147483647", 2147483647],
  ])("preserves %s as %i units", (text, quantity) => {
    const r = read(text);
    expect(r.erros).toEqual([]);
    expect(r.produtos[0]).toMatchObject({ quantidade: quantity, controla_estoque: true });
  });

  it("rejects the bad line without reserving the code or preventing the corrected line", () => {
    const r = readSpreadsheet("codigo;nome;preco;estoque\nP1;Produto;10;-5\nP1;Produto;10;5\n");
    if ("erro" in r) throw new Error(r.erro);
    expect(r.erros).toHaveLength(1);
    expect(r.produtos).toEqual([
      expect.objectContaining({ linha: 3, codigo: "P1", quantidade: 5 }),
    ]);
  });

});
