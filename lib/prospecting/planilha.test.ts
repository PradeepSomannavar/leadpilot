import { describe, expect, it } from "vitest";

import { parseImportFile, type SheetMatrix } from "@/lib/spreadsheet/read-file";
import { readProspectingSpreadsheet, SPREADSHEET_MAX_ROWS } from "@/lib/prospecting/spreadsheet";

function ok(sheet: SheetMatrix) {
  const r = readProspectingSpreadsheet(sheet);
  if ("erro" in r) throw new Error(r.erro);
  return r;
}

function p(r: ReturnType<typeof ok>, i: number) {
  return r.candidatos[i]?.prospect;
}

describe("Read prospecting spreadsheet", () => {
  it("CSV preview identifies duplicates and their first spreadsheet occurrence", async () => {
    const csv = new TextEncoder().encode(
      'Empresa;Telefone;Cidade\r\n\r\nPadaria Um;11999990000;"São\r\nPaulo"\r\n\r\nPadaria Dois;11999990000;Campinas',
    );
    const file = await parseImportFile(csv.buffer, "lista.csv", { maxLinhas: 2 });
    if (!file.ok) throw new Error(file.error);

    const r = ok(file.sheet);

    expect(r.candidatos.map((c) => c.linha)).toEqual([3]);
    expect(r.erros).toEqual([
      expect.objectContaining({ linha: 5, codigo: "repetido_na_planilha", detalhe: "linha 3" }),
    ]);
  });

  it("Reads Portuguese headers and normalizes phones to E.164", () => {
    const r = ok({
      headers: ["Empresa", "Telefone", "Site", "Segmento", "Cidade"],
      rows: [["Padaria Exemplo", "(11) 99999-0000", "https://exemplo.com.br", "padaria", "São Paulo"]],
    });
    expect(r.erros).toEqual([]);
    expect(r.candidatos).toHaveLength(1);
    expect(p(r, 0)).toMatchObject({
      key: "planilha:+5511999990000",
      name: "Padaria Exemplo",
      phone: "+5511999990000",
      website: "https://exemplo.com.br/",
      category: "padaria",
      address: "São Paulo",
      maps_url: null,
      rating: null,
      reviews: null,
    });
  });

  it("Reads English headers without changing cell content", () => {
    const r = ok({
      headers: ["Business", "Phone", "Website", "Segment", "City"],
      rows: [["Padaria Exemplo", "(11) 99999-0000", "https://exemplo.com.br", "padaria", "São Paulo"]],
    });
    expect(r.erros).toEqual([]);
    expect(p(r, 0)).toMatchObject({
      name: "Padaria Exemplo", phone: "+5511999990000", website: "https://exemplo.com.br/",
      category: "padaria", address: "São Paulo",
    });
  });

  it("Reads Spanish headers ignoring accents and case", () => {
    const r = ok({
      headers: ["NOMBRE", "Teléfono", "Sitio Web", "Dirección"],
      rows: [["Panadería Sol", "+351 912 345 678", "https://sol.pt", "Lisbon"]],
    });
    expect(p(r, 0)).toMatchObject({
      name: "Panadería Sol",
      phone: "+351912345678",
      website: "https://sol.pt/",
      address: "Lisbon",
    });
  });

  it("Accepts international phones with +", () => {
    const r = ok({ headers: ["empresa", "telefone"], rows: [["Empresa PT", "+351 912 345 678"]] });
    expect(p(r, 0)?.phone).toBe("+351912345678");
  });

  it("Blank and invalid phones have DIFFERENT reasons with row numbers", () => {
    const r = ok({
      headers: ["empresa", "telefone"],
      rows: [
        ["Good", "(11) 99999-0000"],
        ["Sem fone", ""],
        ["Fone curto", "1234"],
      ],
    });
    expect(r.candidatos).toHaveLength(1);
    expect(r.erros).toEqual([
      { linha: 3, telefone: null, codigo: "sem_telefone", motivo: "No phone." },
      { linha: 4, telefone: null, codigo: "telefone_invalido", motivo: "Invalid phone number." },
    ]);
  });

  it("Duplicate file phones retain the first row and reference it from later rows", () => {
    const r = ok({
      headers: ["empresa", "telefone"],
      rows: [
        ["Primeira", "(11) 99999-0000"],
        ["Segunda", "11 99999-0000"],
      ],
    });
    expect(r.candidatos.map((c) => c.prospect.name)).toEqual(["Primeira"]);
    expect(r.erros).toEqual([
      {
        linha: 3,
        telefone: "+5511999990000",
        codigo: "repetido_na_planilha",
        motivo: "Phone repeated in the spreadsheet.",
        detalhe: "linha 2",
      },
    ]);
  });

  it("Rejects one-letter names", () => {
    const r = ok({ headers: ["empresa", "telefone"], rows: [["A", "(11) 99999-0000"]] });
    expect(r.candidatos).toEqual([]);
    expect(r.erros).toEqual([
      { linha: 2, telefone: null, codigo: "sem_nome", motivo: "No company name." },
    ]);
  });

  it("Over 500 data rows rejects the entire file", () => {
    const rows = Array.from({ length: SPREADSHEET_MAX_ROWS + 1 }, (_, i) => [
      `Empresa ${i}`,
      `(11) 9${String(i).padStart(4, "0")}-0000`,
    ]);
    const r = readProspectingSpreadsheet({ headers: ["empresa", "telefone"], rows });
    expect(r).toEqual({ erro: "At most 500 data rows." });
  });

  it("Accepts exactly 500 rows", () => {
    const rows = Array.from({ length: SPREADSHEET_MAX_ROWS }, (_, i) => [
      `Empresa ${i}`,
      `(11) 9${String(i).padStart(4, "0")}-0000`,
    ]);
    expect(ok({ headers: ["empresa", "telefone"], rows }).candidatos).toHaveLength(500);
  });

  it("Missing phone column returns a file error listing found columns", () => {
    const r = readProspectingSpreadsheet({ headers: ["empresa", "cidade"], rows: [["X Ltda", "Rio"]] });
    expect(r).toHaveProperty("erro");
    const errorLocal = "erro" in r ? r.erro : "";
    expect(errorLocal).toContain("empresa, cidade");
    expect(errorLocal).toContain("telefone");
  });

  it("Missing name column returns a file error", () => {
    const r = readProspectingSpreadsheet({ headers: ["telefone", "cidade"], rows: [["11999990000", "Rio"]] });
    expect(r).toHaveProperty("erro");
  });

  it("socials accepts only http(s), discarding javascript:", () => {
    const r = ok({
      headers: ["empresa", "telefone", "instagram", "facebook"],
      rows: [
        [
          "Store",
          "(11) 99999-0000",
          "javascript:alert(1)",
          "https://facebook.com/loja https://instagram.com/loja",
        ],
      ],
    });
    expect(p(r, 0)?.socials).toEqual([
      "https://facebook.com/loja",
      "https://instagram.com/loja",
    ]);
  });

  it("Site accepts http(s), adds https:// to bare domains and nulls javascript:", () => {
    const r = ok({
      headers: ["empresa", "telefone", "site"],
      rows: [
        ["Loja A", "(11) 99999-0001", "www.loja-a.com.br"],
        ["Loja B", "(11) 99999-0002", "javascript:alert(1)"],
        ["Loja C", "(11) 99999-0003", "http://loja-c.com.br/"],
      ],
    });
    expect(r.candidatos.map((c) => c.prospect.website)).toEqual([
      "https://www.loja-a.com.br/",
      null,
      "http://loja-c.com.br/",
    ]);
  });

  it("Accepts up to 5 emails separated by commas, semicolons or spaces", () => {
    const r = ok({
      headers: ["empresa", "telefone", "email"],
      rows: [["Store", "(11) 99999-0000", "a@x.com; b@x.com, c@x.com d@x.com e@x.com f@x.com sem-arroba"]],
    });
    expect(p(r, 0)?.emails).toEqual(["a@x.com", "b@x.com", "c@x.com", "d@x.com", "e@x.com"]);
  });

  it("Lists unrecognized columns", () => {
    const r = ok({
      headers: ["empresa", "telefone", "observação interna"],
      rows: [["Store", "(11) 99999-0000", "x"]],
    });
    expect(r.colunasIgnoradas).toEqual(["observação interna"]);
  });

  it("Ignores entirely blank rows without error while retaining row numbering", () => {
    const r = ok({
      headers: ["empresa", "telefone"],
      rows: [
        ["Um", "(11) 99999-0000"],
        ["", ""],
        ["", "(11) 98888-0000"],
      ],
    });
    expect(r.candidatos).toHaveLength(1);
    expect(r.erros).toEqual([
      { linha: 4, telefone: null, codigo: "sem_nome", motivo: "No company name." },
    ]);
  });
});
