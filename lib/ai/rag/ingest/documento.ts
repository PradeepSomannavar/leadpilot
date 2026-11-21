/** DE ARQUIVO A TEXTO — a metade que faltava do caminho de documento. */

import { createAdminClient } from "@/lib/supabase/admin";
import {
  ArquivoBinarioError,
  extractMarkdownText,
} from "@/lib/ai/rag/extractors/markdown";
import { extractPdfText, PdfExtractError } from "@/lib/ai/rag/extractors/pdf";
import { extractCsvText, CsvExtractError } from "@/lib/ai/rag/extractors/csv";

/** Bucket privado onde os arquivos de conhecimento vivem (nome histórico). */
export const BUCKET_DE_CONHECIMENTO = "ai-policy";

/** Extensões que o produto sabe ler hoje. */
export const EXTENSOES_ACEITAS = ["pdf", "md", "txt", "csv"] as const;
export type ExtensaoAceita = (typeof EXTENSOES_ACEITAS)[number];

/**
 * Falha de extração com motivo LEGÍVEL — ela vai direto para a linha da fonte e
 * para a Central de avisos, onde quem lê é o dono do negócio.
 */
export class ErroDeExtracao extends Error {
  readonly code = "extracao_falhou";
  readonly detalhe?: string;

  constructor(message: string, detalhe?: string) {
    super(message);
    this.name = "ErroDeExtracao";
    this.detalhe = detalhe;
  }
}

export function resolverExtensao(
  nomeOuCaminho: string,
  mimeType?: string,
): ExtensaoAceita | null {
  const ext = nomeOuCaminho.split(".").pop()?.toLowerCase() ?? "";
  if ((EXTENSOES_ACEITAS as readonly string[]).includes(ext)) return ext as ExtensaoAceita;
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType === "text/markdown" || mimeType === "text/x-markdown") return "md";
  if (mimeType === "text/plain") return "txt";
  if (mimeType === "text/csv") return "csv";
  return null;
}

/** Baixa o arquivo do Storage e devolve o texto puro. */
export async function extrairTextoDoArquivo(
  blobPath: string,
  extensaoDeclarada?: string,
): Promise<{ texto: string; extensao: ExtensaoAceita }> {
  const extensao = resolverExtensao(extensaoDeclarada ?? blobPath);
  if (!extensao) {
    const extBruta = (extensaoDeclarada ?? blobPath.split(".").pop() ?? "?").toLowerCase();
    // Excel (.xlsx/.xls) tem instrução própria — a genérica ("envie PDF...") não
    // ensina o caminho de saída, que é exportar como CSV (mesma decisão de …
    if (extBruta === "xlsx" || extBruta === "xls") {
      throw new ErroDeExtracao(
        "I don't read Excel directly — in Excel, use \"Save as\" → \"CSV UTF-8 (comma delimited)\" and send the CSV.",
      );
    }
    throw new ErroDeExtracao(
      // As DUAS intenções ficam: a chave é FIXA (só chave fixa tem tradução — é o
      // ponto do #1049 e da issue #1046) e o texto é o da main, que passou a …
      "I can't read this type of file. Send a PDF, Markdown (.md), CSV (.csv), or text (.txt) file.",
      extBruta || extensaoDeclarada || blobPath.split(".").pop() || "unknown extension",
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

  let texto: string;
  if (extensao === "pdf") {
    try {
      texto = await extractPdfText(buffer);
    } catch (err) {
      if (err instanceof PdfExtractError) {
        // A mensagem que chega à pessoa é SEMPRE a de "só imagens escaneadas" —
        // é a única frase que faz sentido pra quem não sabe o que é pdfjs-dist. …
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
  } else if (extensao === "csv") {
    try {
      texto = extractCsvText(buffer);
    } catch (err) {
      // Mesma regra, e ela não é estilo: esta mensagem chega à tela pela rota de
      // upload, que a passa por `t()`.
      if (err instanceof CsvExtractError) {
        throw new ErroDeExtracao("Failed to process the file upload.", err.message);
      }
      throw new ErroDeExtracao(
        "Failed to process the file upload.",
        err instanceof Error ? err.message : String(err),
      );
    }
  } else {
    // `.txt` e `.md` seguem o mesmo caminho: a limpeza de frontmatter é inócua
    // num texto puro, e a decodificação é a MESMA para os dois — um segundo …
    try {
      texto = extractMarkdownText(buffer);
    } catch (err) {
      if (err instanceof ArquivoBinarioError) {
        throw new ErroDeExtracao(
          "I couldn't read this file as text: the bytes don't form Markdown or plain text. Save the material as UTF-8 (or ANSI) and send it again — if the file isn't a text file, send a PDF.",
        );
      }
      throw err;
    }
  }

  if (texto.trim().length === 0) {
    throw new ErroDeExtracao("the file has no text at all to index");
  }

  return { texto, extensao };
}
