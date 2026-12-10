import { describe, expect, it } from "vitest";

import { readSpreadsheet } from "./spreadsheet";

const URL_A = "https://cdn.revenda.com.br/carro-1/frente.jpg";
const URL_B = "https://cdn.revenda.com.br/carro-1/painel.jpg";
const URL_C = "https://cdn.revenda.com.br/carro-1/interior.jpg";

function read(csv: string) {
  const result = readSpreadsheet(csv);
  if ("erro" in result) throw new Error(`não deveria ser erro de planilha: ${result.erro}`);
  return result;
}

describe("lerPlanilha — photo URL column", () => {
  it("recognizes `foto` and returns links in spreadsheet order", () => {
    const { produtos: products, erros: errors, colunasIgnoradas: columnsIgnored } = read(
      `codigo,nome,preco,foto\nIP15,iPhone 15,5499,${URL_A}|${URL_B}|${URL_C}\n`,
    );

    expect(columnsIgnored).toEqual([]);
    expect(errors).toEqual([]);
    expect(products[0]!.fotos).toEqual([URL_A, URL_B, URL_C]);
  });

  it("rows without a photo column still import exactly as before", () => {
    const { produtos: products } = read("codigo,nome,preco\nIP15,iPhone 15,5499\n");



    expect(products[0]).not.toHaveProperty("fotos");
  });

  it("empty cells also declare no photo: price-list reimports preserve screen photos", () => {
    const { produtos: products, erros: errors } = read("codigo,nome,preco,foto\nIP15,iPhone 15,5499,\n");

    expect(errors).toEqual([]);
    expect(products[0]).not.toHaveProperty("fotos");
  });

  it("Spanish headers also match the column", () => {
    const { produtos: products } = read("codigo,nombre,precio,fotos\nIP15,iPhone 15,5499," + URL_A + "\n");

    expect(products[0]!.fotos).toEqual([URL_A]);
  });

  it("more than 5 photos reject the row instead of silently dropping links", () => {
    const urls = Array.from({ length: 6 }, (_, i) => `https://cdn.revenda.com.br/c/f${i + 1}.jpg`);
    const { produtos: products, erros: errors } = read(`codigo,nome,preco,foto\nIP15,iPhone 15,5499,${urls.join("|")}\n`);

    expect(products).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.linha).toBe(2);
    expect(errors[0]!.motivo).toBe(
      "the row has 6 photos — the product accepts up to 5. Keep the first 5 in the column.",
    );
  });

  it("non-http(s) addresses reject the row with the raw value in the message", () => {
    const { produtos: products, erros: errors } = read(
      "codigo,nome,preco,foto\nIP15,iPhone 15,5499,www.cdn.revenda.com.br/frente.jpg\n",
    );

    expect(products).toEqual([]);
    expect(errors[0]!.motivo).toBe(
      'photo not recognized ("www.cdn.revenda.com.br/frente.jpg") — use the full address, starting with http:// or https://',
    );
  });

  it("non-http(s) schemes reject the row", () => {
    const { produtos: products, erros: errors } = read("codigo,nome,preco,foto\nIP15,iPhone 15,5499,ftp://cdn/f.jpg\n");

    expect(products).toEqual([]);
    expect(errors).toHaveLength(1);
  });

  it("invalid rows do not block the others: remaining spreadsheet rows import", () => {
    const { produtos: products, erros: errors } = read(
      `codigo,nome,preco,foto\nP1,Um,10,${URL_A}\nP2,Dois,20,nao-e-url\nP3,Tres,30,\n`,
    );

    expect(products.map((p) => p.codigo)).toEqual(["P1", "P3"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.linha).toBe(3);
  });
});
