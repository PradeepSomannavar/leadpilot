/** Embedding do RAG — indexação e busca, o mesmo modelo dos dois lados. */

import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { embed, embedMany } from "ai";

import {
  DIMENSOES_DO_EMBEDDING,
  modeloDeEmbedding,
  resolverChaveDeEmbedding,
  type ChaveDeEmbedding,
  type PontoDeEmbedding,
} from "@/lib/ai/embeddings/chave";
import { gatewayHeaders, type ModelId } from "@/lib/ai/gateway";
import { logger } from "@/lib/logger";
// O par (provedor, modelo): a mesma régua dos demais caminhos (issue #2377).
import { ParProvedorModeloInvalidoError, validarParProvedorModelo } from "@/lib/ai/par-provedor-modelo";

export interface EmbedOptions {
  organizationId: string;
  /**
   * Qual ponto de IA está chamando. Muda apenas de QUAL binding a chave sai —
   * o modelo é o mesmo por contrato, e divergir quebraria o recall em silêncio.
   */
  ponto?: PontoDeEmbedding;
  /**
   * Chave já resolvida. Existe para o indexador resolver UMA vez e embedar N
   * chunks:
   */
  chave?: ChaveDeEmbedding;
  model?: ModelId;
}

export interface EmbedResult {
  embedding: number[];
  promptTokens: number;
  model: string;
}

export interface EmbedManyResult {
  embeddings: number[][];
  promptTokens: number;
  model: string;
}

/** Falta de chave é um ESTADO do tenant, não um acidente: tipo próprio para quem
 *  chama poder mostrar a tela certa em vez de repetir um erro genérico. */
export class SemChaveDeEmbeddingError extends Error {
  readonly code = "embedding_sem_chave";
  constructor(readonly organizationId: string) {
    super(
      "This organization has no embedding key to index or query the material. Add an OpenAI or OpenRouter key in Credentials.",
    );
    this.name = "SemChaveDeEmbeddingError";
  }
}

/**
 * Tudo que as duas entradas decidem ANTES de chamar o provedor. Extraído para
 * que `embedText` e `embedTexts` não possam divergir numa régua.
 */
async function prepararEmbedding(opts: EmbedOptions) {
  const chave =
    opts.chave ?? (await resolverChaveDeEmbedding(opts.organizationId, opts.ponto));
  if (!chave) {
    throw new SemChaveDeEmbeddingError(opts.organizationId);
  }

  const modelId = String(opts.model ?? modeloDeEmbedding(chave.provedor));

  // O PAR ANTES DE INDEXAR OU CONSULTAR (issue #2377) — caminho de LEITURA,
  // que era justamente um dos que falhavam sozinhos.
  const parDeEmbedding = validarParProvedorModelo(chave.provedor, modelId);
  if (!parDeEmbedding.valido) {
    logger.warn("ia: par provedor+modelo recusado antes da chamada", {
      organization_id: opts.organizationId,
      purpose: opts.ponto,
      provider: chave.provedor,
      model: modelId,
      origem_da_configuracao: opts.chave ? "chave_resolvida_antes" : "chave_da_organizacao",
      motivo: parDeEmbedding.motivo,
    });
    throw new ParProvedorModeloInvalidoError(chave.provedor, modelId, parDeEmbedding.motivo, opts.ponto);
  }

  // COM gateway: a string `openai/text-embedding-3-small` é roteada por ele, que
  // lê `AI_GATEWAY_API_KEY` do process.env.
  const resolvido = chave.viaGateway
    ? modelId
    : chave.provedor === "google"
      ? createGoogleGenerativeAI({ apiKey: chave.apiKey ?? "" }).embeddingModel(
          modelId.replace(/^google\//, ""),
        )
      : createOpenAI({
        apiKey: chave.apiKey ?? "",
        ...(chave.baseUrl ? { baseURL: chave.baseUrl } : {}),
      }).textEmbeddingModel(
        chave.provedor === "openrouter" ? modelId : modelId.replace(/^openai\//, ""),
      );

  const headers = chave.viaGateway
    ? gatewayHeaders({ organizationId: opts.organizationId })
    : undefined;

  // O Gemini devolve 3072 dimensões por padrão; pedir 1536 é o que deixa a
  // coluna `vector(1536)` servir aos dois provedores sem migration.
  const extrasDoProvedor =
    chave.provedor === "google"
      ? {
          providerOptions: {
            google: {
              outputDimensionality: DIMENSOES_DO_EMBEDDING,
              taskType:
                opts.ponto === "embedding_consultar" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT",
            },
          },
        }
      : {};

  return { modelId, resolvido, headers, extrasDoProvedor };
}

/**
 * Dimensão asserida a cada chamada: divergir de modelo quebra o recall em
 * SILÊNCIO (os vetores deixam de ser comparáveis), e uma chamada recusada é …
 */
function conferirDimensao(embedding: number[], modelId: string): void {
  if (embedding.length !== DIMENSOES_DO_EMBEDDING) {
    throw new Error(
      `embedding with ${embedding.length} dimensions, expected ${DIMENSOES_DO_EMBEDDING} (contract pin ${modelId}) — recall would break silently`,
    );
  }
}

function tokensDoUso(usage: unknown): number {
  const u = usage as { tokens?: number; promptTokens?: number } | undefined;
  return u?.tokens ?? u?.promptTokens ?? 0;
}

export async function embedText(
  content: string,
  opts: EmbedOptions,
): Promise<EmbedResult> {
  const { modelId, resolvido, headers, extrasDoProvedor } = await prepararEmbedding(opts);

  const result = await embed({
    model: resolvido,
    value: content,
    headers,
    ...extrasDoProvedor,
  });

  conferirDimensao(result.embedding, modelId);

  return { embedding: result.embedding, promptTokens: tokensDoUso(result.usage), model: modelId };
}

/** Vários textos numa chamada, para quem indexa em volume. */
export async function embedTexts(
  contents: string[],
  opts: EmbedOptions,
): Promise<EmbedManyResult> {
  // A lista vazia sai sem chamar o provedor, mas DEPOIS de preparar:
  const { modelId, resolvido, headers, extrasDoProvedor } = await prepararEmbedding(opts);

  if (contents.length === 0) {
    return { embeddings: [], promptTokens: 0, model: modelId };
  }

  const result = await embedMany({
    model: resolvido,
    values: contents,
    headers,
    ...extrasDoProvedor,
  });

  // Um vetor por texto, na ordem. Sem esta conta, quem chama gravaria o
  // embedding de um pedaço na linha de outro — acervo errado respondendo com …
  if (result.embeddings.length !== contents.length) {
    throw new Error(
      `batch embedding returned ${result.embeddings.length} vectors for ${contents.length} texts (model ${modelId}) — the order would no longer match the excerpts`,
    );
  }
  for (const embedding of result.embeddings) {
    conferirDimensao(embedding, modelId);
  }

  return {
    embeddings: result.embeddings,
    promptTokens: tokensDoUso(result.usage),
    model: modelId,
  };
}
