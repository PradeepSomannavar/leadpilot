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

/**
 * Defensivo: acima disso o material vira milhares de chunks embedados por um
 * envio só.
 */
export const CSV_MAX_LINHAS_DE_DADOS = 2000;

/**
 * Extrai texto buscável de um buffer CSV.
 * Lança `CsvExtractError` com frase de gente em toda falha.
 */
export function extractCsvText(buffer: Buffer): string {
  const decodificado = decodificarCsv(buffer);
  if ("erro" in decodificado) {
    throw new CsvExtractError(decodificado.erro);
  }

  const linhas = parseCsv(decodificado.texto);
  if (linhas.length === 0) {
    throw new CsvExtractError("the spreadsheet is empty");
  }

  const [cabecalho, ...dados] = linhas as [string[], ...string[][]];
  if (dados.length === 0) {
    throw new CsvExtractError("the spreadsheet only has a header, with no data rows at all");
  }
  if (dados.length > CSV_MAX_LINHAS_DE_DADOS) {
    throw new CsvExtractError(
      `the spreadsheet has ${dados.length} rows of data — the limit for knowledge material is ${CSV_MAX_LINHAS_DE_DADOS}. Split it into smaller files or use the product catalog.`,
    );
  }

  const blocos = dados
    .map((linha) =>
      cabecalho
        .map((coluna, i) => {
          const nomeColuna = coluna.trim();
          const valor = (linha[i] ?? "").trim();
          if (!nomeColuna || !valor) return null;
          return `${nomeColuna}: ${valor}`;
        })
        .filter((campo): campo is string => campo !== null)
        .join("\n"),
    )
    .filter((bloco) => bloco.length > 0);

  if (blocos.length === 0) {
    throw new CsvExtractError("no row has content to index");
  }

  return blocos.join("\n\n");
}
