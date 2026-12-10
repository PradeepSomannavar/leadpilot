import { describe, expect, it } from "vitest";

import { readSpreadsheet } from "./spreadsheet";

const FAKE_DICTIONARY: Record<string, string> = {};
const complain = (text: string): string => FAKE_DICTIONARY[text] ?? text;

describe("lerPlanilha — error messages pass through t()", () => {
  it("returns the English price error, including the text after the raw value", () => {
    const csv = "codigo,nome,preco\nX1,Produto,abc\n";
    const result = readSpreadsheet(csv, complain);
    if ("erro" in result) throw new Error("não deveria ser erro de planilha inteira");
    expect(result.erros).toHaveLength(1);
    const reason = result.erros[0]!.motivo;
    expect(reason).toBe('price not recognized ("abc") — write it like this: 5,499.00');
  });

  it("returns the English cost error", () => {
    const csv = "codigo,nome,preco,custo\nX1,Produto,10.00,xyz\n";
    const result = readSpreadsheet(csv, complain);
    if ("erro" in result) throw new Error("não deveria ser erro de planilha inteira");
    expect(result.erros[0]!.motivo).toBe('cost not recognized ("xyz")');
  });

  it("returns the English duplicate-code error", () => {
    const csv = "codigo,nome,preco\nDUP,Um,10.00\nDUP,Dois,20.00\n";
    const result = readSpreadsheet(csv, complain);
    if ("erro" in result) throw new Error("não deveria ser erro de planilha inteira");
    expect(result.erros[0]!.motivo).toBe('duplicate code in the spreadsheet ("DUP") — already on row 2');
  });

  it("duplicate-code error is English even without a translator", () => {
    const csv = "codigo,nome,preco\nDUP,Um,10.00\nDUP,Dois,20.00\n";
    const result = readSpreadsheet(csv);
    if ("erro" in result) throw new Error("não deveria ser erro de planilha inteira");
    expect(result.erros[0]!.motivo).toBe('duplicate code in the spreadsheet ("DUP") — already on row 2');
  });

  it("without a translator, the default error remains English", () => {
    const csv = "codigo,nome,preco\nX1,Produto,abc\n";
    const result = readSpreadsheet(csv);
    if ("erro" in result) throw new Error("não deveria ser erro de planilha inteira");
    expect(result.erros[0]!.motivo).toBe('price not recognized ("abc") — write it like this: 5,499.00');
  });
});

const ES: Record<string, string> = {};
const spanish = (text: string): string => ES[text] ?? text;

function refusal(csv: string, t?: (s: string) => string): string {
  const r = readSpreadsheet(csv, t);
  if (!("erro" in r)) throw new Error("a planilha deveria ter sido recusada inteira");
  return r.erro;
}

describe("lerPlanilha — rejection names the missing column", () => {
  it("has a name, lacks price: asks for price without mentioning the existing column", () => {
    const error = refusal("nome,marca\nCafé,Melitta\n");
    expect(error).toBe("The spreadsheet needs a price column. Found: nome, marca.");
    expect(error).not.toContain("name column");
  });

  it("has a price, lacks name: asks for name", () => {
    const error = refusal("preco,marca\n9.90,Melitta\n");
    expect(error).toBe("The spreadsheet needs a name column. Found: preco, marca.");
    expect(error).not.toContain("price column");
  });

  it("both missing: asks for both", () => {
    const error = refusal("marca,categoria\nMelitta,Café\n");
    expect(error).toBe(
      "The spreadsheet needs a name column and a price column. Found: marca, categoria.",
    );
  });

  it("the named missing column remains the same when a translator is supplied", () => {


    const error = refusal("nome,marca\nCafé,Melitta\n", spanish);
    expect(error).toBe("The spreadsheet needs a price column. Found: nome, marca.");
    expect(error).not.toContain("name column");
  });
});

describe("lerPlanilha — every column alias maps to its field", () => {
  type Product = Extract<ReturnType<typeof readSpreadsheet>, { produtos: unknown }>["produtos"][number];


  const FIELDS: Record<string, { ancora: string; celula: string; le: (p: Product) => unknown; esperado: unknown }> = {
    codigo: { ancora: "nome;preco", celula: "ABC-1", le: (p) => p.codigo, esperado: "ABC-1" },
    nome: { ancora: "preco", celula: "Café", le: (p) => p.nome, esperado: "Café" },
    preco: { ancora: "nome", celula: "1.200,00", le: (p) => p.preco_cents, esperado: 120000 },
    custo: { ancora: "nome;preco", celula: "8,50", le: (p) => p.custo_cents, esperado: 850 },
    marca: { ancora: "nome;preco", celula: "Melitta", le: (p) => p.marca, esperado: "Melitta" },
    categoria: { ancora: "nome;preco", celula: "Bebidas", le: (p) => p.categoria, esperado: "Bebidas" },
    quantidade: {
      ancora: "nome;preco",
      celula: "7",
      le: (p) => [p.quantidade, p.controla_estoque],
      esperado: [7, true],
    },
  };

  const ANCHOR_CELL: Record<string, string> = { nome: "Café", preco: "10" };

  const ALIASES: ReadonlyArray<readonly [campo: string, apelido: string]> = [

    ...["codigo", "código", "code", "sku", "ref", "referencia", "referência", "reference", "cod"].map((a) => ["codigo", a] as const),
    ...["nome", "produto", "descricao", "descrição", "description", "titulo", "título", "title", "item"].map((a) => ["nome", a] as const),
    ...["preco", "price", "valor", "preco de venda", "sale price", "venda"].map((a) => ["preco", a] as const),
    ...["custo", "preco de custo", "cost price", "compra"].map((a) => ["custo", a] as const),
    ...["marca", "fabricante"].map((a) => ["marca", a] as const),
    ...["categoria", "tipo", "departamento"].map((a) => ["categoria", a] as const),
    ...["quantidade", "estoque", "qtd", "qtde", "qty"].map((a) => ["quantidade", a] as const),


    ...["Code", "Referencia"].map((a) => ["codigo", a] as const),
    ...["Categoría", "Departamento"].map((a) => ["categoria", a] as const),
    ...["Branding", "Fabricante"].map((a) => ["marca", a] as const),
    ...["Purchase"].map((a) => ["custo", a] as const),

    ...["Nombre", "Producto", "Descripción", "Artículo"].map((a) => ["nome", a] as const),
    ...["Precio", "Precio de venta", "Venta"].map((a) => ["preco", a] as const),
    ...["Costo", "Coste", "Precio de costo", "Precio de coste"].map((a) => ["custo", a] as const),
    ...["Cantidad", "Existencias", "Stock"].map((a) => ["quantidade", a] as const),
  ];

  it.each(ALIASES)("%s ← %s", (field, alias) => {
    const { ancora: anchor, celula: cell, le: read, esperado: expected } = FIELDS[field]!;
    const header = `${alias};${anchor}`;
    const row = `${cell};${anchor.split(";").map((c) => ANCHOR_CELL[c]).join(";")}`;
    const result = readSpreadsheet(`${header}\n${row}\n`);
    if ("erro" in result) throw new Error(`planilha recusada: ${result.erro}`);
    expect(result.colunasIgnoradas).toEqual([]);
    expect(read(result.produtos[0]!)).toEqual(expected);
  });
});

describe("lerPlanilha — Spanish spreadsheet", () => {
  it("complete header as written by Excel", () => {
    const csv = [
      "Código;Producto;Precio;Costo;Marca;Categoría;Cantidad",
      "CAF-1;Café molido;1.200,50;800,00;Melitta;Bebidas;12",
    ].join("\n");
    const result = readSpreadsheet(csv);
    if ("erro" in result) throw new Error(`planilha recusada: ${result.erro}`);
    expect(result.erros).toEqual([]);
    expect(result.colunasIgnoradas).toEqual([]);
    expect(result.produtos).toEqual([
      {
        linha: 2,
        codigo: "CAF-1",
        nome: "Café molido",
        preco_cents: 120050,
        custo_cents: 80000,
        marca: "Melitta",
        categoria: "Bebidas",
        quantidade: 12,
        controla_estoque: true,
      },
    ]);
  });

  it("Descripción names the product (like Portuguese `descrição`) and Precio de venda is the price", () => {
    const result = readSpreadsheet("Descripción;Precio de venta;Existencias\nTaza de barro;15,00;3\n");
    if ("erro" in result) throw new Error(`planilha recusada: ${result.erro}`);
    expect(result.colunasIgnoradas).toEqual([]);
    expect(result.produtos[0]).toMatchObject({
      nome: "Taza de barro",
      preco_cents: 1500,
      quantidade: 3,
      controla_estoque: true,
    });
  });

  it("mixed Portuguese and Spanish headers", () => {
    const result = readSpreadsheet("Nome;Precio;Estoque\nLivro;30,00;4\n");
    if ("erro" in result) throw new Error(`planilha recusada: ${result.erro}`);
    expect(result.colunasIgnoradas).toEqual([]);
    expect(result.produtos[0]).toMatchObject({ nome: "Livro", preco_cents: 3000, quantidade: 4 });
  });

  it("when neither name nor price is present, the error names both and lists found headers", () => {
    expect(refusal("Marca;Categoría\nMelitta;Café\n")).toBe(
      "The spreadsheet needs a name column and a price column. Found: Marca, Categoría.",
    );
  });
});

describe("lerPlanilha — description column beside the name column", () => {
  it.each([
    ["nome;descricao;preco", "Massageador;Com calor e 3 velocidades;350,00"],
    ["descricao;nome;preco", "Com calor e 3 velocidades;Massageador;350,00"],
    ["Descrição;Produto;Preço", "Com calor e 3 velocidades;Massageador;350,00"],
  ])("%s: name stays name, description stays description", (header, row) => {
    const r = readSpreadsheet(`${header}\n${row}\n`);
    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos[0]).toMatchObject({ nome: "Massageador", descricao: "Com calor e 3 velocidades" });
    expect(r.colunasIgnoradas).toEqual([]);
  });

  it.each([
    ["nombre;descripcion;precio", "Masajeador;Con calor y 3 velocidades;350,00"],
    ["descripcion;nombre;precio", "Con calor y 3 velocidades;Masajeador;350,00"],
  ])("in Spanish, %s: same behavior in either order", (header, row) => {
    const r = readSpreadsheet(`${header}\n${row}\n`);
    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos[0]).toMatchObject({ nome: "Masajeador", descricao: "Con calor y 3 velocidades" });
  });

  it("empty description cells omit `descricao`, preserving the screen-stored value", () => {
    const r = readSpreadsheet("nome;descricao;preco\nMassageador;;350,00\n");
    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos[0]).not.toHaveProperty("descricao");
  });

  it("spreadsheets without a description column do not declare a description", () => {
    const r = readSpreadsheet("nome;preco\nMassageador;350,00\n");
    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos[0]).not.toHaveProperty("descricao");
  });

  it("two naming columns: no special rule, first still wins", () => {
    const r = readSpreadsheet("nome;produto;preco\nMassageador;Outro;350,00\n");
    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos[0]).toMatchObject({ nome: "Massageador" });
    expect(r.produtos[0]).not.toHaveProperty("descricao");
  });

  it("description fits the product schema limit (2000)", () => {
    const r = readSpreadsheet(`nome;descricao;preco\nMassageador;${"a".repeat(2500)};350,00\n`);
    if ("erro" in r) throw new Error(r.erro);
    expect(r.produtos[0]!.descricao).toHaveLength(2000);
  });
});
