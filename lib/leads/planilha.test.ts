import { describe, expect, it } from "vitest";

import { readLeadSpreadsheet } from "./spreadsheet";

const DICTIONARY_FAKE: Record<string, string> = {
  "The spreadsheet is empty.": "EMPTY SPREADSHEET.",
  "The spreadsheet needs a column with the deal's or contact's name. Found: ":
    "MISSING NAME COLUMN. Found: ",
  "no column": "NO COLUMN",
  "no deal name and no contact name": "MISSING DEAL AND CONTACT NAME",
  "unrecognized value (": "UNRECOGNIZED VALUE (",
  " — write it like this: 1,200.00": " — USE THIS FORMAT: 1,200.00",
  "unrecognized phone number (": "UNRECOGNIZED PHONE (",
  " — the deal was created without a contact": " — DEAL CREATED WITHOUT CONTACT",
};
const shout = (text: string): string => DICTIONARY_FAKE[text] ?? text;

describe("lerPlanilhaDeLeads — errors pass through t()", () => {
  it("empty spreadsheet", () => {
    const result = readLeadSpreadsheet("", shout);
    expect(result).toEqual({ erro: "EMPTY SPREADSHEET." });
  });

  it("no name or contact column", () => {
    const csv = "telefone\n11999999999\n";
    const result = readLeadSpreadsheet(csv, shout);
    expect(result).toEqual({
      erro: "MISSING NAME COLUMN. Found: telefone.",
    });
  });

  it("row without deal or contact name", () => {
    const csv = "nome,telefone\n,11999999999\n";
    const result = readLeadSpreadsheet(csv, shout);
    if ("erro" in result) throw new Error("não deveria ser erro de planilha inteira");
    expect(result.erros[0]!.motivo).toBe("MISSING DEAL AND CONTACT NAME");
  });

  it("unrecognized value: translates fully, including text after raw value", () => {
    const csv = "nome,valor\nNegócio,abc\n";
    const result = readLeadSpreadsheet(csv, shout);
    if ("erro" in result) throw new Error("não deveria ser erro de planilha inteira");
    expect(result.erros[0]!.motivo).toBe('UNRECOGNIZED VALUE ("abc") — USE THIS FORMAT: 1,200.00');
  });

  it("unrecognized phone: translates fully", () => {
    const csv = "nome,telefone\nNegócio,abc\n";
    const result = readLeadSpreadsheet(csv, shout);
    if ("erro" in result) throw new Error("não deveria ser erro de planilha inteira");
    expect(result.erros[0]!.motivo).toBe(
      'UNRECOGNIZED PHONE ("abc") — DEAL CREATED WITHOUT CONTACT',
    );

    expect(result.leads).toHaveLength(1);
  });

  it("without t function: identical prior behavior, falls back to original text", () => {
    const csv = "nome,valor\nNegócio,abc\n";
    const result = readLeadSpreadsheet(csv);
    if ("erro" in result) throw new Error("não deveria ser erro de planilha inteira");
    expect(result.erros[0]!.motivo).toBe('unrecognized value ("abc") — write it like this: 1,200.00');
  });
});

describe("lerPlanilhaDeLeads — every column alias reaches its field", () => {
  type Lead = Extract<ReturnType<typeof readLeadSpreadsheet>, { leads: unknown }>["leads"][number];


  const FIELDS: Record<string, { celula: string; le: (l: Lead) => unknown; esperado: unknown }> = {
    titulo: { celula: "Reforma", le: (l) => [l.title, l.nome_do_contato], esperado: ["Reforma", null] },
    contato: { celula: "Ana", le: (l) => l.nome_do_contato, esperado: "Ana" },
    telefone: { celula: "11999998888", le: (l) => l.telefone, esperado: "+5511999998888" },
    email: { celula: "ana@exemplo.com", le: (l) => l.email, esperado: "ana@exemplo.com" },
    descricao: { celula: "texto livre", le: (l) => l.description, esperado: "texto livre" },
    valor: { celula: "1.200,00", le: (l) => l.value_cents, esperado: 120000 },
    origem: { celula: "feira", le: (l) => l.source, esperado: "feira" },
    etiquetas: { celula: "vip;novo", le: (l) => l.tags, esperado: ["vip", "novo"] },
  };

  const ALIASES: ReadonlyArray<readonly [campo: string, apelido: string]> = [

    ...["nome", "titulo", "título", "lead", "negocio", "negócio", "oportunidade", "empresa", "assunto"].map(
      (a) => ["titulo", a] as const,
    ),
    ...["nome do contato", "contato", "responsavel", "responsável", "pessoa"].map((a) => ["contato", a] as const),
    ...["telefone", "celular", "whatsapp", "fone", "phone"].map((a) => ["telefone", a] as const),
    ...["email", "e-mail"].map((a) => ["email", a] as const),
    ...["descricao", "descrição", "observacao", "observação", "observacoes", "observações", "notas", "detalhes"].map(
      (a) => ["descricao", a] as const,
    ),
    ...["valor", "preco", "preço", "ticket", "value"].map((a) => ["valor", a] as const),
    ...["origem", "fonte", "canal", "source"].map((a) => ["origem", a] as const),
    ...["tags", "etiquetas", "marcadores"].map((a) => ["etiquetas", a] as const),

    ...["Nombre", "Oportunidad", "Asunto"].map((a) => ["titulo", a] as const),
    ...["Nombre del contacto", "Contacto", "Responsable", "Persona"].map((a) => ["contato", a] as const),
    ...["Teléfono", "Móvil"].map((a) => ["telefone", a] as const),
    ...["Correo", "Correo electrónico"].map((a) => ["email", a] as const),
    ...["Descripción", "Observación", "Observaciones", "Detalles"].map((a) => ["descricao", a] as const),
    ...["Precio", "Importe", "Monto"].map((a) => ["valor", a] as const),
    ...["Origen", "Fuente"].map((a) => ["origem", a] as const),
  ];

  it.each(ALIASES)("%s ← %s", (field, nickname) => {
    const { celula: cell, le: read, esperado: expected } = FIELDS[field]!;


    const names = field === "titulo" || field === "contato";
    const csv = names ? `${nickname}\n${cell}\n` : `titulo,${nickname}\nNegócio,${cell}\n`;
    const result = readLeadSpreadsheet(csv);
    if ("erro" in result) throw new Error(`planilha recusada: ${result.erro}`);
    expect(result.colunasIgnoradas).toEqual([]);
    expect(read(result.leads[0]!)).toEqual(expected);
  });
});

describe("lerPlanilhaDeLeads — Spanish spreadsheet", () => {
  it("full header as Excel writes it", () => {
    const csv = [
      "Nombre;Nombre del contacto;Teléfono;Correo electrónico;Descripción;Precio;Origen;Etiquetas",
      "Reforma de cocina;Ana García;+34 612 345 678;ana@ejemplo.com;Pidió presupuesto;1.200,50;Feria;vip, nuevo",
    ].join("\n");
    const result = readLeadSpreadsheet(csv);
    if ("erro" in result) throw new Error(`planilha recusada: ${result.erro}`);
    expect(result.erros).toEqual([]);
    expect(result.colunasIgnoradas).toEqual([]);
    expect(result.leads).toEqual([
      {
        linha: 2,
        title: "Reforma de cocina",
        description: "Pidió presupuesto",
        value_cents: 120050,
        telefone: "+34612345678",
        nome_do_contato: "Ana García",
        email: "ana@ejemplo.com",
        tags: ["vip", "nuevo"],
        source: "Feria",
      },
    ]);
  });

  it("comma-separated with móvil and observaciones", () => {
    const csv = [
      "Nombre,Contacto,Móvil,Correo,Observaciones",
      "Curso de inglés,Luis Pérez,+34 699 111 222,luis@ejemplo.com,Llamar el lunes",
    ].join("\n");
    const result = readLeadSpreadsheet(csv);
    if ("erro" in result) throw new Error(`planilha recusada: ${result.erro}`);
    expect(result.colunasIgnoradas).toEqual([]);
    expect(result.leads[0]).toMatchObject({
      title: "Curso de inglés",
      nome_do_contato: "Luis Pérez",
      telefone: "+34699111222",
      email: "luis@ejemplo.com",
      description: "Llamar el lunes",
    });
  });

  it("mixed pt + es header", () => {
    const result = readLeadSpreadsheet("Nome,Teléfono,Correo\nLoja,11999998888,a@b.co\n");
    if ("erro" in result) throw new Error(`planilha recusada: ${result.erro}`);
    expect(result.colunasIgnoradas).toEqual([]);
    expect(result.leads[0]).toMatchObject({ title: "Loja", telefone: "+5511999998888", email: "a@b.co" });
  });

  it("two headers for same field: first wins, second reported ignored", () => {
    const result = readLeadSpreadsheet("Nombre,Asunto\nUno,Dos\n");
    if ("erro" in result) throw new Error(`planilha recusada: ${result.erro}`);
    expect(result.leads[0]!.title).toBe("Uno");
    expect(result.colunasIgnoradas).toEqual(["Asunto"]);
  });

  it("only teléfono and correo without deal/contact name remains rejected", () => {
    const result = readLeadSpreadsheet("Teléfono,Correo\n11999998888,a@b.co\n");
    expect(result).toEqual({
      erro: "The spreadsheet needs a column with the deal's or contact's name. Found: Teléfono, Correo.",
    });
  });
});
