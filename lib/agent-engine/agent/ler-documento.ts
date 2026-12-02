
import type { Queryable } from "../queue/queue";
import type { extrairTextoDoArquivo } from "@/lib/ai/rag/ingest/documento";
import {
  lerMaterial,
  leitorDePool,
  type OrigemDoConteudo,
} from "@/lib/ai/knowledge/conteudo-do-material";


export const TETO_DE_CARACTERES_DO_DOCUMENTO = 24_000;

export interface DocumentoLido {
  ok: true;
  source_id: string;
  nome: string;
  origem: OrigemDoConteudo;

  conteudo: string;

  total: number;

  truncado: boolean;

  motivo: string | null;
}

export type ErroDaLeituraDeDocumento = {
  ok: false;
  error: {
    code: "documento_nao_encontrado" | "documento_vazio" | "internal_error";
    message: string;
  };
};

export type ResultadoDaLeituraDeDocumento = DocumentoLido | ErroDaLeituraDeDocumento;


export function renderizarParesDeFaq(
  items: readonly { question: string; answer: string }[],
): string {
  return items.map((pair) => `P: ${pair.question}\nR: ${pair.answer}`).join("\n\n");
}


/**
 * Lê UM material do acervo da organização do turno. Escopado por
 * `organizationId` — id de outra empresa é MISS, não vazamento.
 */
export async function lerDocumentoDoMaterial(
  db: Queryable,
  args: { organizationId: string; sourceId: string },
  deps?: {

    /** Injeção para teste: a extração do blob real fala com o Storage. */
    extrair?: typeof extrairTextoDoArquivo;

    aviso?: (messageLocal: string, data?: Record<string, unknown>) => void;
  },
): Promise<ResultadoDaLeituraDeDocumento> {
  const sourceId = typeof args.sourceId === "string" ? args.sourceId.trim() : "";
  if (sourceId === "") {
    return {
      ok: false,
      error: {
        code: "documento_nao_encontrado",
        message:
          "there's no material with that id in the knowledge base — check the id in the document index (in brackets).",
      },
    };
  }

  const read = await lerMaterial(
    leitorDePool(db),
    { orgId: args.organizationId, sourceId },
    deps?.extrair !== undefined ? { extrair: deps.extrair } : undefined,
  );

  if (!read.ok) {
    if (read.falha === "nao_encontrado") {
      return {
        ok: false,
        error: {
          code: "documento_nao_encontrado",
          message:
            "there's no material with that id in this company's knowledge base — check the id in the document index (in brackets).",
        },
      };
    }
    deps?.aviso?.("reading the document failed in the database", { source_id: sourceId.slice(0, 64) });
    return {
      ok: false,
      error: {
        code: "internal_error",
        message:
          "couldn't read this material right now — carry on with what you already know and don't make up facts.",
      },
    };
  }

  const material = read.material;
  const raw =
    material.origem === "faq" && material.itens !== null
      ? renderizarParesDeFaq(material.itens)
      : (material.conteudo ?? "");

  if (raw.trim() === "") {
    return {
      ok: false,
      error: {
        code: "documento_vazio",
        message:
          `${(material.motivo ?? "this material has no readable text.")} Reply with what you already know and don't make up its content.`,
      },
    };
  }

  let content = raw;
  let truncated = material.truncado;
  let reason = material.motivo;
  if (raw.length > TETO_DE_CARACTERES_DO_DOCUMENTO) {
    content = raw.slice(0, TETO_DE_CARACTERES_DO_DOCUMENTO);
    truncated = true;
    reason =
      `the material has ${raw.length} characters and the reading delivered the first ${TETO_DE_CARACTERES_DO_DOCUMENTO}; the rest wasn't read — don't claim what would only be there.`;
  } else if (truncated && reason === null) {
    reason =
      `the material has ${material.total} items and the reading delivered the first ${material.itens?.length ?? material.total}; the rest wasn't read.`;
  }

  return {
    ok: true,
    source_id: sourceId,
    nome: material.nome,
    origem: material.origem,
    conteudo: content,
    total: material.total,
    truncado: truncated,
    motivo: reason,
  };
}
