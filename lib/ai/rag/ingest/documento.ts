

import { createAdminClient } from "@/lib/supabase/admin";
import {
  ArquivoBinarioError,
  extractMarkdownText,
} from "@/lib/ai/rag/extractors/markdown";
import { extractPdfText, PdfExtractError } from "@/lib/ai/rag/extractors/pdf";
import { extractCsvText, CsvExtractError } from "@/lib/ai/rag/extractors/csv";


export const BUCKET_DE_CONHECIMENTO = "ai-policy";


export const EXTENSOES_ACEITAS = ["pdf", "md", "txt", "csv"] as const;
export type ExtensaoAceita = (typeof EXTENSOES_ACEITAS)[number];


export class ErroDeExtracao extends Error {
  readonly code = "extracao_falhou";
  readonly detalhe?: string;

  constructor(message: string, detail?: string) {
    super(message);
    this.name = "ErroDeExtracao";
    this.detalhe = detail;
  }
}

export function resolverExtensao(
  nameOrPath: string,
  mimeType?: string,
): ExtensaoAceita | null {
  const ext = nameOrPath.split(".").pop()?.toLowerCase() ?? "";
  if ((EXTENSOES_ACEITAS as readonly string[]).includes(ext)) return ext as ExtensaoAceita;
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType === "text/markdown" || mimeType === "text/x-markdown") return "md";
  if (mimeType === "text/plain") return "txt";
  if (mimeType === "text/csv") return "csv";
  return null;
}


export async function extrairTextoDoArquivo(
  blobPath: string,
  declaredExtension?: string,
): Promise<{ texto: string; extensao: ExtensaoAceita }> {
  const extension = resolverExtensao(declaredExtension ?? blobPath);
  if (!extension) {
    const rawExt = (declaredExtension ?? blobPath.split(".").pop() ?? "?").toLowerCase();


    if (rawExt === "xlsx" || rawExt === "xls") {
      throw new ErroDeExtracao(
        "I don't read Excel directly — in Excel, use \"Save as\" → \"CSV UTF-8 (comma delimited)\" and send the CSV.",
      );
    }
    throw new ErroDeExtracao(


      "I can't read this type of file. Send a PDF, Markdown (.md), CSV (.csv), or text (.txt) file.",
      rawExt || declaredExtension || blobPath.split(".").pop() || "unknown extension",
    );
  }

  const admin = createAdminClient();
  const { data: blob, error } = await admin.storage.from(BUCKET_DE_CONHECIMENTO).download(blobPath);

  if (error || !blob) {
    throw new ErroDeExtracao(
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
        throw new ErroDeExtracao(
          "I couldn't extract text from this PDF. If it's only scanned images, there's no text to read at all — send a version with selectable text.",
        );
      }
      throw new ErroDeExtracao(
        "Failed to process the file upload.",
        err instanceof Error ? err.message : String(err),
      );
    }
  } else if (extension === "csv") {
    try {
      text = extractCsvText(buffer);
    } catch (err) {


      if (err instanceof CsvExtractError) {
        throw new ErroDeExtracao("Failed to process the file upload.", err.message);
      }
      throw new ErroDeExtracao(
        "Failed to process the file upload.",
        err instanceof Error ? err.message : String(err),
      );
    }
  } else {


    try {
      text = extractMarkdownText(buffer);
    } catch (err) {
      if (err instanceof ArquivoBinarioError) {
        throw new ErroDeExtracao(
          "I couldn't read this file as text: the bytes don't form Markdown or plain text. Save the material as UTF-8 (or ANSI) and send it again — if the file isn't a text file, send a PDF.",
        );
      }
      throw err;
    }
  }

  if (text.trim().length === 0) {
    throw new ErroDeExtracao("the file has no text at all to index");
  }

  return { texto: text, extensao: extension };
}
