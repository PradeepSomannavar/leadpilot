

import { createAdminClient } from "@/lib/supabase/admin";
import {
  BinaryFileError,
  extractMarkdownText,
} from "@/lib/ai/rag/extractors/markdown";
import { extractPdfText, PdfExtractError } from "@/lib/ai/rag/extractors/pdf";
import { extractCsvText, CsvExtractError } from "@/lib/ai/rag/extractors/csv";


export const KNOWLEDGE_BUCKET = "ai-policy";


export const ACCEPTED_EXTENSIONS = ["pdf", "md", "txt", "csv"] as const;
export type AcceptedExtension = (typeof ACCEPTED_EXTENSIONS)[number];


export class ExtractionError extends Error {
  readonly code = "extracao_falhou";
  readonly detalhe?: string;

  constructor(message: string, detail?: string) {
    super(message);
    this.name = "ErroDeExtracao";
    this.detalhe = detail;
  }
}

export function resolveExtension(
  nameOrPath: string,
  mimeType?: string,
): AcceptedExtension | null {
  const ext = nameOrPath.split(".").pop()?.toLowerCase() ?? "";
  if ((ACCEPTED_EXTENSIONS as readonly string[]).includes(ext)) return ext as AcceptedExtension;
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType === "text/markdown" || mimeType === "text/x-markdown") return "md";
  if (mimeType === "text/plain") return "txt";
  if (mimeType === "text/csv") return "csv";
  return null;
}


export async function extractFileText(
  blobPath: string,
  declaredExtension?: string,
): Promise<{ texto: string; extensao: AcceptedExtension }> {
  const extension = resolveExtension(declaredExtension ?? blobPath);
  if (!extension) {
    const rawExt = (declaredExtension ?? blobPath.split(".").pop() ?? "?").toLowerCase();


    if (rawExt === "xlsx" || rawExt === "xls") {
      throw new ExtractionError(
        "I don't read Excel directly — in Excel, use \"Save as\" → \"CSV UTF-8 (comma delimited)\" and send the CSV.",
      );
    }
    throw new ExtractionError(


      "I can't read this type of file. Send a PDF, Markdown (.md), CSV (.csv), or text (.txt) file.",
      rawExt || declaredExtension || blobPath.split(".").pop() || "unknown extension",
    );
  }

  const admin = createAdminClient();
  const { data: blob, error } = await admin.storage.from(KNOWLEDGE_BUCKET).download(blobPath);

  if (error || !blob) {
    throw new ExtractionError(
      "The file is no longer stored. Send it again.",
      error?.message ?? "file not found in Storage",
    );
  }

  const buffer = Buffer.from(await blob.arrayBuffer());

  let text: string;
  if (extension === "pdf") {
    try {
      text = await extractPdfText(buffer);
    } catch (err) {
      if (err instanceof PdfExtractError) {


        if (err.motivo !== "sem_texto") {
          console.error("[extracao-pdf] falha de infraestrutura, não de conteúdo:", err.message);
        }
        throw new ExtractionError(
          "I couldn't extract text from this PDF. If it's only scanned images, there's no text to read at all — send a version with selectable text.",
        );
      }
      throw new ExtractionError(
        "Failed to process the file upload.",
        err instanceof Error ? err.message : String(err),
      );
    }
  } else if (extension === "csv") {
    try {
      text = extractCsvText(buffer);
    } catch (err) {


      if (err instanceof CsvExtractError) {
        throw new ExtractionError("Failed to process the file upload.", err.message);
      }
      throw new ExtractionError(
        "Failed to process the file upload.",
        err instanceof Error ? err.message : String(err),
      );
    }
  } else {


    try {
      text = extractMarkdownText(buffer);
    } catch (err) {
      if (err instanceof BinaryFileError) {
        throw new ExtractionError(
          "I couldn't read this file as text: the bytes don't form Markdown or plain text. Save the material as UTF-8 (or ANSI) and send it again — if the file isn't a text file, send a PDF.",
        );
      }
      throw err;
    }
  }

  if (text.trim().length === 0) {
    throw new ExtractionError("the file has no text at all to index");
  }

  return { texto: text, extensao: extension };
}
