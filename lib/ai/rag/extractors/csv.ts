/** CSV text extractor for the RAG ingestion pipeline. */

import { decodificarCsv, parseCsv } from "@/lib/contacts/csv";

export class CsvExtractError extends Error {
  constructor(
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = "CsvExtractError";
  }
}


export const CSV_MAX_LINHAS_DE_DADOS = 2000;


export function extractCsvText(buffer: Buffer): string {
  const decoded = decodificarCsv(buffer);
  if ("erro" in decoded) {
    throw new CsvExtractError(decoded.erro);
  }

  const rows = parseCsv(decoded.texto);
  if (rows.length === 0) {
    throw new CsvExtractError("the spreadsheet is empty");
  }

  const [header, ...data] = rows as [string[], ...string[][]];
  if (data.length === 0) {
    throw new CsvExtractError("the spreadsheet only has a header, with no data rows at all");
  }
  if (data.length > CSV_MAX_LINHAS_DE_DADOS) {
    throw new CsvExtractError(
      `the spreadsheet has ${data.length} rows of data — the limit for knowledge material is ${CSV_MAX_LINHAS_DE_DADOS}. Split it into smaller files or use the product catalog.`,
    );
  }

  const blocks = data
    .map((row) =>
      header
        .map((column, i) => {
          const columnName = column.trim();
          const value = (row[i] ?? "").trim();
          if (!columnName || !value) return null;
          return `${columnName}: ${value}`;
        })
        .filter((field): field is string => field !== null)
        .join("\n"),
    )
    .filter((block) => block.length > 0);

  if (blocks.length === 0) {
    throw new CsvExtractError("no row has content to index");
  }

  return blocks.join("\n\n");
}
