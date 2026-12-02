
import { strFromU8, unzipSync } from "fflate";

import { decodificarCsv, parseCsvComLinhas } from "@/lib/contacts/csv";

export type SheetMatrix = {
  headers: string[];
  rows: string[][];

  rowNumbers?: number[];
};
type RowRead = { cells: string[]; rowNumber: number };

export const IMPORT_MAX_BYTES = 2 * 1024 * 1024;
export const IMPORT_MAX_DATA_ROWS = 2_000;

const XLSX_MAX_XML_BYTES = 40 * 1024 * 1024;
const XLSX_MAX_ROW_NUMBER = 1_048_576;

export type Leitura = { ok: true; sheet: SheetMatrix } | { ok: false; error: string };

export function isXlsxFilename(name: string): boolean {
  return name.toLowerCase().endsWith(".xlsx");
}

export function isCsvFilename(name: string): boolean {
  return name.toLowerCase().endsWith(".csv");
}

export type OpcoesDeLeitura = { maxLinhas?: number };

export async function parseImportFile(
  bytes: ArrayBuffer,
  filename: string,
  options: OpcoesDeLeitura = {},
): Promise<Leitura> {
  const maxRows = options.maxLinhas ?? IMPORT_MAX_DATA_ROWS;
  if (bytes.byteLength > IMPORT_MAX_BYTES) {
    return { ok: false, error: `File larger than ${IMPORT_MAX_BYTES} bytes.` };
  }
  if (isXlsxFilename(filename)) return parseXlsx(bytes, maxRows);
  if (isCsvFilename(filename)) return parseCsvBytes(bytes, maxRows);
  return { ok: false, error: "Unsupported format — upload a .csv or .xlsx." };
}


function matrixToSpreadsheet(matrix: RowRead[], maxRows: number): Leitura {
  if (matrix.length < 2) {
    return { ok: false, error: "I need a header and at least one data row." };
  }
  const headers = matrix[0]!.cells.map((h) => h.trim());
  const rows = matrix.slice(1);
  if (rows.length > maxRows) {
    return { ok: false, error: `At most ${maxRows} data rows.` };
  }
  const width = headers.length;
  const normalized = rows.map(({ cells }) => {
    const out = cells.slice(0, width);
    while (out.length < width) out.push("");
    return out;
  });
  return {
    ok: true,
    sheet: { headers, rows: normalized, rowNumbers: rows.map(({ rowNumber }) => rowNumber) },
  };
}

function parseCsvBytes(bytes: ArrayBuffer, maxRows: number): Leitura {
  const decoded = decodificarCsv(bytes);
  if ("erro" in decoded) return { ok: false, error: decoded.erro };
  return matrixToSpreadsheet(parseCsvComLinhas(decoded.texto), maxRows);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[e.toLowerCase()] ?? whole;
  });
}


function textOfRuns(xml: string): string {
  let out = "";
  for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += decodeXml(m[1] ?? "");
  return out;
}


function indexOfColumn(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, "").toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function valueOfCell(attrs: string, body: string, shared: string[]): string {
  const type = /\bt="([^"]+)"/.exec(attrs)?.[1];
  if (type === "inlineStr") return textOfRuns(body);
  const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
  if (v === undefined) return "";
  if (type === "s") return shared[Number(v)] ?? "";
  if (type === "b") return v === "1" ? "TRUE" : "FALSE";
  if (type === "str" || type === "e" || type === "d") return decodeXml(v);

  // geradores gravam para um CNPJ ou telefone digitado como número.
  const n = Number(v);
  return Number.isFinite(n) ? String(n) : v;
}

function parseXlsx(bytes: ArrayBuffer, maxRows: number): Leitura {
  let files: Record<string, Uint8Array>;
  let largeTooMuch = false;
  try {
    files = unzipSync(new Uint8Array(bytes), {
      filter: (f) => {
        const useful =
          f.name === "xl/workbook.xml" ||
          f.name === "xl/_rels/workbook.xml.rels" ||
          f.name === "xl/sharedStrings.xml" ||
          /^xl\/worksheets\/[^/]+\.xml$/.test(f.name);
        if (useful && f.originalSize > XLSX_MAX_XML_BYTES) largeTooMuch = true;
        return useful && !largeTooMuch;
      },
    });
  } catch {
    return { ok: false, error: "Couldn't read the XLSX file." };
  }
  if (largeTooMuch) return { ok: false, error: "Spreadsheet too large to import at once." };

  const text = (nameLocal: string) => {
    const a = files[nameLocal];
    return a ? strFromU8(a) : null;
  };
  const workbook = text("xl/workbook.xml");
  if (workbook === null) return { ok: false, error: "Couldn't read the XLSX file." };


  const rid = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(workbook)?.[1];
  const rels = text("xl/_rels/workbook.xml.rels") ?? "";
  let target: string | undefined;
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    if (m[0].includes(`Id="${rid}"`)) target = /Target="([^"]+)"/.exec(m[0])?.[1];
  }
  const path = target ? `xl/${target.replace(/^\/?xl\//, "").replace(/^\//, "")}` : "xl/worksheets/sheet1.xml";
  const tab = text(path);
  if (tab === null) return { ok: false, error: "Empty spreadsheet." };

  const shared = [...(text("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    textOfRuns(m[1] ?? ""),
  );

  const matrixLocal: RowRead[] = [];
  let rowNumber = 0;
  for (const [, attrs, body] of tab.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    // O XLSX pode omitir os registros das linhas em branco. O atributo r é o

    const declared = Number(/(?:^|\s)r="(\d+)"/.exec(attrs ?? "")?.[1]);
    rowNumber = declared > rowNumber && declared <= XLSX_MAX_ROW_NUMBER ? declared : rowNumber + 1;
    const cellsLocal: string[] = [];
    for (const c of (body ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1] ?? "";
      const ref = /\br="([A-Z]+\d*)"/i.exec(attrs)?.[1];
      const i = ref ? indexOfColumn(ref) : cellsLocal.length;
      while (cellsLocal.length < i) cellsLocal.push("");
      cellsLocal[i] = valueOfCell(attrs, c[2] ?? "", shared);
    }
    if (cellsLocal.some((v) => v.trim() !== "")) matrixLocal.push({ cells: cellsLocal, rowNumber });
  }
  return matrixToSpreadsheet(matrixLocal, maxRows);
}
