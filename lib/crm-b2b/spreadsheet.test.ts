import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { parseImportFile } from "@/lib/crm-b2b/spreadsheet";

function xlsx(parts: Record<string, string>): ArrayBuffer {
  const zip = zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)])));
  return zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer;
}

const WORKBOOK = `<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>
<sheet name="Leads" sheetId="2" r:id="rId2"/><sheet name="Outra" sheetId="1" r:id="rId1"/></sheets></workbook>`;
const RELS = `<?xml version="1.0"?><Relationships>
<Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="worksheet" Target="worksheets/sheet2.xml"/></Relationships>`;
const SHARED_ITEMS = `<?xml version="1.0"?><sst><si><t>Empresa</t></si><si><t>CNPJ</t></si><si><t>Pessoa</t></si>
<si><t>Telefone</t></si><si><t>Silva &amp; Filhos</t></si><si><r><t>Jos</t></r><r><t xml:space="preserve">é Silva</t></r></si></sst>`;
const TAB_CORRECT = `<?xml version="1.0"?><worksheet><cols><col min="1" max="4"/></cols><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>
<row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2"><v>1.1222333000181E+13</v></c><c r="C2" t="s"><v>5</v></c><c r="D2" t="inlineStr"><is><t>(85) 99999-1111</t></is></c></row>
<row r="3"/>
<row r="4"><c r="A4" t="inlineStr"><is><t>Só a empresa</t></is></c><c r="B4" s="1"/></row>
</sheetData></worksheet>`;
const TAB_WRONG = `<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>não sou a primeira aba</t></is></c></row></sheetData></worksheet>`;

describe("parseImportFile — XLSX", () => {
  it("Reads the first sheet in workbook order with shared, rich and inline text", async () => {
    const r = await parseImportFile(
      xlsx({
        "xl/workbook.xml": WORKBOOK,
        "xl/_rels/workbook.xml.rels": RELS,
        "xl/sharedStrings.xml": SHARED_ITEMS,
        "xl/worksheets/sheet1.xml": TAB_WRONG,
        "xl/worksheets/sheet2.xml": TAB_CORRECT,
      }),
      "clientes.xlsx",
    );
    expect(r).toEqual({
      ok: true,
      sheet: {
        headers: ["Empresa", "CNPJ", "Pessoa", "Telefone"],
        rows: [
          ["Silva & Filhos", "11222333000181", "José Silva", "(85) 99999-1111"],
          ["Só a empresa", "", "", ""],
        ],
        rowNumbers: [2, 4],
      },
    });
  });

  it("A nonspreadsheet zip and old .xls reject with a message without throwing", async () => {
    const notSpreadsheet = await parseImportFile(xlsx({ "leia-me.txt": "oi" }), "x.xlsx");
    expect(notSpreadsheet.ok).toBe(false);
    const garbage = await parseImportFile(strToU8("não é zip").buffer as ArrayBuffer, "x.xlsx");
    expect(garbage).toEqual({ ok: false, error: "Couldn't read the XLSX file." });
    const xls = await parseImportFile(new ArrayBuffer(10), "antigo.xls");
    expect(xls).toEqual({ ok: false, error: "Unsupported format — upload a .csv or .xlsx." });
  });

  it("CSV still uses the contact parser for Portuguese Excel with `;`", async () => {
    const r = await parseImportFile(strToU8("Empresa;CNPJ\nACME;11.222.333/0001-81\n").buffer as ArrayBuffer, "a.csv");
    expect(r).toEqual({
      ok: true,
      sheet: {
        headers: ["Empresa", "CNPJ"],
        rows: [["ACME", "11.222.333/0001-81"]],
        rowNumbers: [2],
      },
    });
  });
});
