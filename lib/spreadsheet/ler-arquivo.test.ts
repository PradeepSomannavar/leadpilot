import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { IMPORT_MAX_DATA_ROWS, parseImportFile } from "@/lib/spreadsheet/ler-arquivo";

function csv(text: string): ArrayBuffer {
  const b = new TextEncoder().encode(text);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}


function csvLatin1(text: string): ArrayBuffer {
  const bytes = Uint8Array.from(text, (ch) => ch.charCodeAt(0) & 0xff);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function xlsx(options: {
  abas: { nome: string; arquivo: string }[];
  celulas: (shared: string[]) => string;
  compartilhados?: string[];
}): ArrayBuffer {
  const shared = options.compartilhados ?? [];
  const files: Record<string, Uint8Array> = {
    "xl/workbook.xml": strToU8(
      `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${options.abas
        .map((a, i) => `<sheet name="${a.nome}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join("")}</sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<Relationships>${options.abas
        .map((a, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/${a.arquivo}"/>`)
        .join("")}</Relationships>`,
    ),
  };
  for (const tab of options.abas) {
    files[`xl/worksheets/${tab.arquivo}`] = strToU8(options.celulas(shared));
  }
  if (shared.length > 0) {
    files["xl/sharedStrings.xml"] = strToU8(
      `<sst>${shared.map((t) => `<si><t>${t}</t></si>`).join("")}</sst>`,
    );
  }
  const zipped = zipSync(files);
  return zipped.buffer.slice(
    zipped.byteOffset,
    zipped.byteOffset + zipped.byteLength,
  ) as ArrayBuffer;
}

describe("parseImportFile — teto of rows", () => {
  it("respeita maxLinhas and diz the teto efetivo in the message", async () => {
    const r = await parseImportFile(csv("empresa;telefone\nA;1\nB;2\nC;3\n"), "lista.csv", {
      maxLinhas: 2,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("2");
  });

  it("aceita exatamente maxLinhas rows of dados", async () => {
    const r = await parseImportFile(csv("empresa;telefone\nA;1\nB;2\n"), "lista.csv", {
      maxLinhas: 2,
    });
    expect(r.ok).toBe(true);
  });

  it("without opções the teto continues being the of 2.000 rows", async () => {
    const body = (n: number) =>
      "empresa;telefone\n" + Array.from({ length: n }, (_, i) => `E${i};${i}`).join("\n") + "\n";
    expect(IMPORT_MAX_DATA_ROWS).toBe(2_000);
    expect((await parseImportFile(csv(body(2_000)), "lista.csv")).ok).toBe(true);
    const r = await parseImportFile(csv(body(2_001)), "lista.csv");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("2000");
  });
});

describe("parseImportFile — formato", () => {
  it("rejection .txt", async () => {
    const r = await parseImportFile(csv("empresa;telefone\nA;1\n"), "lista.txt");
    expect(r).toEqual({ ok: false, error: "Unsupported format — upload a .csv or .xlsx." });
  });
});

describe("parseImportFile — CSV with the dois separadores", () => {
  it("ponto and vírgula (Excel in português), with acento in UTF-8", async () => {
    const r = await parseImportFile(
      csv(
        "empresa;telefone;cidade\n" +
          "Padaria São João;(11) 99999-0000;São Paulo\n" +
          "Açougue Bom Preço;(11) 98888-0000;Campinas\n",
      ),
      "lista.csv",
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sheet.headers).toEqual(["empresa", "telefone", "cidade"]);
    expect(r.sheet.rows).toEqual([
      ["Padaria São João", "(11) 99999-0000", "São Paulo"],
      ["Açougue Bom Preço", "(11) 98888-0000", "Campinas"],
    ]);
  });

  it("vírgula, with vírgula DENTRO of aspas without partir the row", async () => {
    const r = await parseImportFile(
      csv(
        'empresa,telefone,endereco\n' +
          '"Padaria Um, Ltda",(11) 99999-0000,"Rua A, 10 - São Paulo"\n',
      ),
      "lista.csv",
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sheet.rows).toEqual([["Padaria Um, Ltda", "(11) 99999-0000", "Rua A, 10 - São Paulo"]]);
  });

  it("CSV in Latin-1 (what the Excel writes to the escolher the separador) mantém the acento", async () => {
    const r = await parseImportFile(
      csvLatin1("empresa;telefone\nPadaria São João;(11) 99999-0000\n"),
      "lista.csv",
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sheet.rows[0]).toEqual(["Padaria São João", "(11) 99999-0000"]);
  });

  it("CSV with BOM (what the Excel writes in UTF-8) nãthe deixa BOM in the name of the primeira coluna", async () => {
    const r = await parseImportFile(csv("\uFEFFempresa;telefone\nPadaria Um;(11) 99999-0000\n"), "lista.csv");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sheet.headers[0]).toBe("empresa");
  });
});

describe("parseImportFile — XLSX", () => {
  it("preserva the posiçãthe of rows esparsas without contar the lacunas in the teto", async () => {
    const r = await parseImportFile(
      xlsx({
        abas: [{ nome: "List", arquivo: "sheet1.xml" }],
        compartilhados: ["Business", "Padaria Um", "Padaria Dois"],
        celulas: () =>
          "<sheetData>" +
          '<row r="1"><c r="A1" t="s"><v>0</v></c></row>' +
          '<row r="3"/>' +
          '<row r="5"><c r="A5" t="s"><v>1</v></c></row>' +
          '<row r="12"><c r="A12" t="s"><v>2</v></c></row>' +
          "</sheetData>",
      }),
      "lista.xlsx",
      { maxLinhas: 2 },
    );
    expect(r).toEqual({
      ok: true,
      sheet: {
        headers: ["Business"],
        rows: [["Padaria Um"], ["Padaria Dois"]],
        rowNumbers: [5, 12],
      },
    });
  });

  it("lê the primeira aba in the ordem of the abas, with texto compartilhado and número", async () => {
    const r = await parseImportFile(
      xlsx({
        abas: [
          { nome: "List", arquivo: "sheet2.xml" },
          { nome: "Ignored", arquivo: "sheet1.xml" },
        ],
        compartilhados: ["Business", "Phone", "Website", "Padaria Um"],
        celulas: () =>
          "<sheetData>" +
          '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>' +
          '<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2"><v>11999990000</v></c><c r="C2"/></row>' +
          "</sheetData>",
      }),
      "lista.xlsx",
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sheet.headers).toEqual(["Business", "Phone", "Website"]);
    // A célula vazia no fim e o número do telefone chegam como texto, do jeito que o parser

    expect(r.sheet.rows).toEqual([["Padaria Um", "11999990000", ""]]);
  });

  it("the xlsx without abas legíveis nãthe vira planilha vazia silenciosa", async () => {
    const r = await parseImportFile(
      xlsx({ abas: [{ nome: "List", arquivo: "sheet1.xml" }], celulas: () => "<sheetData/>" }),
      "lista.xlsx",
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("header");
  });
});
