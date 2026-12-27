

import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { embed, embedMany } from "ai";

import {
  EMBEDDING_DIMENSIONS,
  embeddingModel,
  resolveEmbeddingKey,
  type EmbeddingKey,
  type EmbeddingPoint,
} from "@/lib/ai/embeddings/key";
import { gatewayHeaders, type ModelId } from "@/lib/ai/gateway";
import { logger } from "@/lib/logger";

import { InvalidProviderModelPairError, validateProviderModelPair } from "@/lib/ai/pair-provider-template";

export interface EmbedOptions {
  organizationId: string;

  ponto?: EmbeddingPoint;

  chave?: EmbeddingKey;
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


export class MissingEmbeddingKeyError extends Error {
  readonly code = "embedding_sem_chave";
  constructor(readonly organizationId: string) {
    super(
      "This organization has no embedding key to index or query the material. Add an OpenAI or OpenRouter key in Credentials.",
    );
    this.name = "SemChaveDeEmbeddingError";
  }
}


async function prepareEmbedding(opts: EmbedOptions) {
  const key =
    opts.chave ?? (await resolveEmbeddingKey(opts.organizationId, opts.ponto));
  if (!key) {
    throw new MissingEmbeddingKeyError(opts.organizationId);
  }

  const modelId = String(opts.model ?? embeddingModel(key.provedor));



  const embeddingPair = validateProviderModelPair(key.provedor, modelId);
  if (!embeddingPair.valido) {
    logger.warn("ia: par provedor+modelo recusado antes da chamada", {
      organization_id: opts.organizationId,
      purpose: opts.ponto,
      provider: key.provedor,
      model: modelId,
      origem_da_configuracao: opts.chave ? "chave_resolvida_antes" : "chave_da_organizacao",
      motivo: embeddingPair.motivo,
    });
    throw new InvalidProviderModelPairError(key.provedor, modelId, embeddingPair.motivo, opts.ponto);
  }



  const resolved = key.viaGateway
    ? modelId
    : key.provedor === "google"
      ? createGoogleGenerativeAI({ apiKey: key.apiKey ?? "" }).embeddingModel(
          modelId.replace(/^google\//, ""),
        )
      : createOpenAI({
        apiKey: key.apiKey ?? "",
        ...(key.baseUrl ? { baseURL: key.baseUrl } : {}),
      }).textEmbeddingModel(
        key.provedor === "openrouter" ? modelId : modelId.replace(/^openai\//, ""),
      );

  const headers = key.viaGateway
    ? gatewayHeaders({ organizationId: opts.organizationId })
    : undefined;



  const providerExtras =
    key.provedor === "google"
      ? {
          providerOptions: {
            google: {
              outputDimensionality: EMBEDDING_DIMENSIONS,
              taskType:
                opts.ponto === "embedding_consultar" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT",
            },
          },
        }
      : {};

  return { modelId, resolvido: resolved, headers, extrasDoProvedor: providerExtras };
}


function checkDimension(embedding: number[], modelId: string): void {
  if (embedding.length !== EMBEDDING_DIMENSIONS) {
    throw new Error(
      `embedding with ${embedding.length} dimensions, expected ${EMBEDDING_DIMENSIONS} (contract pin ${modelId}) — recall would break silently`,
    );
  }
}

function usageTokens(usage: unknown): number {
  const u = usage as { tokens?: number; promptTokens?: number } | undefined;
  return u?.tokens ?? u?.promptTokens ?? 0;
}

export async function embedText(
  content: string,
  opts: EmbedOptions,
): Promise<EmbedResult> {
  const { modelId, resolvido: resolved, headers, extrasDoProvedor: providerExtras } = await prepareEmbedding(opts);

  const result = await embed({
    model: resolved,
    value: content,
    headers,
    ...providerExtras,
  });

  checkDimension(result.embedding, modelId);

  return { embedding: result.embedding, promptTokens: usageTokens(result.usage), model: modelId };
}


export async function embedTexts(
  contents: string[],
  opts: EmbedOptions,
): Promise<EmbedManyResult> {

  const { modelId, resolvido: resolved, headers, extrasDoProvedor: providerExtras } = await prepareEmbedding(opts);

  if (contents.length === 0) {
    return { embeddings: [], promptTokens: 0, model: modelId };
  }

  const result = await embedMany({
    model: resolved,
    values: contents,
    headers,
    ...providerExtras,
  });



  if (result.embeddings.length !== contents.length) {
    throw new Error(
      `batch embedding returned ${result.embeddings.length} vectors for ${contents.length} texts (model ${modelId}) — the order would no longer match the excerpts`,
    );
  }
  for (const embedding of result.embeddings) {
    checkDimension(embedding, modelId);
  }

  return {
    embeddings: result.embeddings,
    promptTokens: usageTokens(result.usage),
    model: modelId,
  };
}
