

import { embedTexts, SemChaveDeEmbeddingError } from "@/lib/ai/embed";
import {
  FamiliaDaBaseIlegivelError,
  modeloDeEmbedding,
  resolverChaveDeEmbedding,
  type ChaveDeEmbedding,
} from "@/lib/ai/embeddings/chave";
import { acquireDebounce } from "@/lib/ai/rag/debounce";
import { chunkText, computeContentHash } from "@/lib/ai/rag/chunker";
import { canonizarTipoDeFonte } from "@/lib/ai/rag/tipos-de-fonte";
import { extrairTextoDoArquivo, ErroDeExtracao } from "@/lib/ai/rag/ingest/documento";
import { estimateTokens } from "@/lib/ai/runtime/history";
import { formatProductForRag, type NuvemshopProduct } from "@/lib/ai/rag/format-product";
import {
  createKnowledgeVersion,
  markVersionReady,
  markVersionFailed,
  activateVersion,
} from "@/lib/ai/rag/version";
import type { EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { createAdminClient } from "@/lib/supabase/admin";
import { NuvemshopApiClient } from "@/lib/nuvemshop/api-client";

const DEBOUNCE_TTL_SEC = 30;
const LAG_WARN_MS = 5 * 60 * 1000;

const RETRY_WITHOUT_KEY_MS = 60 * 60 * 1000;



interface FonteRow {
  id: string;
  organization_id: string;
  agent_id: string | null;
  source_type: string;
  name: string;
  status: string;
  is_active: boolean;
  source_metadata: Record<string, unknown> | null;

  content_hash: string | null;
  last_index_status: string | null;
  active_kb_version_id: string | null;
}


const COLUMNS_OF_SOURCE =
  "id, organization_id, agent_id, source_type, name, status, is_active, source_metadata, content_hash, last_index_status, active_kb_version_id";


interface Piece {
  content: string;
  metadata: Record<string, unknown>;
}

type Result =
  | { tipo: "ok"; versionId: string; chunks: number; contentHash: string }
  | { tipo: "pulado"; motivo: string }
  | { tipo: "erro"; detalhe: string }
  | { tipo: "sem_chave" };



async function loadSource(
  organizationId: string,
  sourceId: string,
): Promise<FonteRow | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("ai_knowledge_sources")
    .select(COLUMNS_OF_SOURCE)
    .eq("id", sourceId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  return (data as FonteRow | null) ?? null;
}





async function markSource(
  organizationId: string,
  sourceId: string,
  fields: Record<string, unknown>,
): Promise<void> {
  try {
    const admin = createAdminClient();
    await admin
      .from("ai_knowledge_sources")
      .update(fields)
      .eq("id", sourceId)
      .eq("organization_id", organizationId);
  } catch (err) {
    console.warn(
      "[rag-indexer] não consegui carimbar o estado da fonte",
      sourceId,
      err instanceof Error ? err.message : String(err),
    );
  }
}





async function warnInCentral(
  organizationId: string,
  source: FonteRow,
  titulo: string,
  body: string,
): Promise<void> {
  try {
    const admin = createAdminClient();
    const { data: alreadyOpen } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("kind", "conhecimento_nao_indexado")
      .eq("ref_id", source.id)
      .is("resolved_at", null)
      .maybeSingle();
    if (alreadyOpen) return;

    await admin.from("agent_inbox_items").insert({
      organization_id: organizationId,
      kind: "conhecimento_nao_indexado",
      severity: "warn",
      title: titulo,
      body: body,
      ref_kind: "ai_knowledge_source",
      ref_id: source.id,
    });
  } catch (err) {
    console.warn(
      "[rag-indexer] não consegui abrir o aviso na Central",
      err instanceof Error ? err.message : String(err),
    );
  }
}







async function piecesOfFaq(source: FonteRow): Promise<Piece[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("ai_faq_items")
    .select("question, answer, position")
    .eq("organization_id", source.organization_id)
    .eq("knowledge_source_id", source.id)
    .order("position", { ascending: true });

  if (error) throw new Error(`itens_da_faq: ${error.message}`);

  const pieces: Piece[] = [];
  for (const it of (data ?? []) as Array<{ question: string; answer: string }>) {
    const text = `Question: ${it.question}
Answer: ${it.answer}`;
    for (const c of chunkText(text)) {
      pieces.push({ content: c, metadata: { source_type: "faq", pergunta: it.question } });
    }
  }
  return pieces;
}


async function piecesOfDocument(source: FonteRow): Promise<Piece[]> {
  const meta = (source.source_metadata ?? {}) as {
    blob_path?: string;
    filename?: string;
    ext?: string;
  };
  const blobPath = meta.blob_path;
  if (!blobPath) throw new ErroDeExtracao("the source doesn't point to any file");

  const { texto: text, extensao: extension } = await extrairTextoDoArquivo(blobPath, meta.ext);
  return chunkText(text, { maxChars: 1600, overlapChars: 200 }).map((c) => ({
    content: c,
    metadata: {
      source_type: "documento",
      arquivo: meta.filename ?? blobPath.split("/").pop() ?? "documento",
      extensao: extension,
    },
  }));
}


// Local spellings below are source contracts in catalogo-da-loja-chega-ao-acervo.test.ts.
async function pedacosDeCatalogo(fonte: FonteRow): Promise<Piece[]> {


  const produtos = await listarCatalogoDaLoja(fonte.organization_id);

  const pieces: Piece[] = [];
  for (const p of produtos) {
    for (const c of chunkText(formatProductForRag(p))) {
      pieces.push({
        content: c,
        metadata: { source_type: "catalogo", product_id: String((p as { id?: unknown }).id ?? "") },
      });
    }
  }
  return pieces;
}



const TETO_DE_PAGINAS = 10;


const EXCERPTS_BY_BATCH = 100;

async function listarCatalogoDaLoja(organizationId: string): Promise<NuvemshopProduct[]> {
  const creds = await credentialsOfStore(organizationId);
  if (!creds) {
    console.warn("[rag-indexer] loja não conectada para a org", organizationId);
    return [];
  }
  const client = new NuvemshopApiClient({
    storeId: creds.storeId,
    accessToken: creds.accessToken,
  });
  const all: NuvemshopProduct[] = [];
  for (let pagina = 1; pagina <= TETO_DE_PAGINAS; pagina += 1) {
    let batch: NuvemshopProduct[];
    try {
      batch = await client.get<NuvemshopProduct[]>(`/products?per_page=200&page=${pagina}`);
    } catch (err) {

      throw new Error(
        `incomplete catalog: page ${pagina} failed (${err instanceof Error ? err.message : String(err)})`,
      );
    }
    if (!Array.isArray(batch) || batch.length === 0) return all;
    all.push(...batch);
    if (batch.length < 200) return all;
  }

  throw new Error(
    `catalog larger than this load's cap: ${all.length} products in ${TETO_DE_PAGINAS} pages. A store this size needs a load with a cursor between runs.`,
  );
}

async function credentialsOfStore(
  organizationId: string,
): Promise<{ accessToken: string; storeId: string } | null> {
  const admin = createAdminClient();

  const { data, error } = await admin
    .from("tenant_integrations")
    .select("id, organization_id, provider, store_metadata, oauth_access_token_encrypted")
    .eq("organization_id", organizationId)
    .eq("provider", "nuvemshop")





    .eq("status", "healthy")
    .maybeSingle();

  if (error || !data) return null;

  const meta = (data as { store_metadata: Record<string, unknown> | null }).store_metadata ?? {};
  const storeId = String(meta["store_id"] ?? meta["id"] ?? "");
  if (!storeId) return null;


  const cifrado = (data as { oauth_access_token_encrypted: string | null })
    .oauth_access_token_encrypted;
  if (!cifrado) return null;
  const { data: decrypted, error: decErr } = await admin.rpc("fn_decrypt_oauth", {
    ciphertext: cifrado,
  });

  if (decErr || !decrypted) return null;
  const accessToken = String(decrypted);
  return accessToken ? { accessToken, storeId } : null;
}




export async function indexarFonte(
  source: FonteRow,
  key: ChaveDeEmbedding,
): Promise<Result> {
  const type = canonizarTipoDeFonte(source.source_type);
  if (type === null) {
    return { tipo: "erro", detalhe: `tipo_de_material_desconhecido:${source.source_type}` };
  }

  let pieces: Piece[];
  try {
    switch (type) {
      case "faq":
        pieces = await piecesOfFaq(source);
        break;
      case "documento":
        pieces = await piecesOfDocument(source);
        break;
      case "catalogo":
        pieces = await pedacosDeCatalogo(source);
        break;
      case "conversas":


        return { tipo: "pulado", motivo: "conversas_tem_pipeline_proprio" };
    }
  } catch (err) {
    if (err instanceof ErroDeExtracao) {

      return {
        tipo: "erro",
        detalhe: err.detalhe ? `${err.message} (${err.detalhe})` : err.message,
      };
    }
    return { tipo: "erro", detalhe: err instanceof Error ? err.message : String(err) };
  }

  if (pieces.length === 0) {
    return { tipo: "pulado", motivo: "sem_conteudo_para_indexar" };
  }



  const template = modeloDeEmbedding(key.provedor);
  const hashDoContent = computeContentHash(pieces.map((p) => p.content).join("\n---\n"));
  if (
    source.content_hash === hashDoContent &&
    source.last_index_status === "success" &&
    source.active_kb_version_id !== null
  ) {
    const { data: versionActive } = await createAdminClient()
      .from("ai_knowledge_versions")
      .select("embedding_model")
      .eq("id", source.active_kb_version_id)
      .eq("organization_id", source.organization_id)
      .maybeSingle();
    if ((versionActive as { embedding_model?: string } | null)?.embedding_model === template) {
      return { tipo: "pulado", motivo: "sem_mudanca" };
    }
  }

  const { versionId, versionNumber } = await createKnowledgeVersion({
    organizationId: source.organization_id,
    knowledgeSourceId: source.id,
    agentId: source.agent_id,
    sourceType: type,
    embeddingModel: template,
  });

  console.warn(
    `[rag-indexer] "${source.name}" → versão ${versionNumber} (${versionId}), ${pieces.length} trecho(s)`,
  );

  const admin = createAdminClient();
  let recorded = 0;


  const failures: Array<{ de: number; ate: number; mensagem: string }> = [];


  for (let start = 0; start < pieces.length; start += EXCERPTS_BY_BATCH) {
    const batch = pieces.slice(start, start + EXCERPTS_BY_BATCH);

    let embeddings: number[][];
    try {


      const r = await embedTexts(
        batch.map((p) => p.content),
        { organizationId: source.organization_id, chave: key },
      );
      embeddings = r.embeddings;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);


      const range = `${start}-${start + batch.length - 1}`;
      await markVersionFailed(versionId, source.organization_id, `embed@lote ${range}: ${detail}`);
      return { tipo: "erro", detalhe: `embedding failed in batch ${range}: ${detail}` };
    }

    const rows = batch.map((p, j) => ({
      organization_id: source.organization_id,
      kb_version_id: versionId,
      knowledge_source_id: source.id,
      position: start + j,
      content: p.content,
      content_hash: computeContentHash(p.content),
      token_count: estimateTokens(p.content),
      embedding: embeddings[j] as unknown as string,
      metadata: p.metadata,
    }));

    const { error: upErr } = await admin.from("ai_chunks").upsert(
      rows,


      { onConflict: "knowledge_source_id,kb_version_id,position", ignoreDuplicates: true },
    );

    if (upErr) {

      failures.push({ de: start, ate: start + rows.length - 1, mensagem: upErr.message });
    } else {
      recorded += rows.length;
    }
  }

  if (recorded === 0) {
    await markVersionFailed(versionId, source.organization_id, "no excerpt saved");
    return { tipo: "erro", detalhe: "nenhum_trecho_gravado" };
  }

  if (failures.length > 0) {
    const howMany = failures.reduce((sum, f) => sum + (f.ate - f.de + 1), 0);
    await markVersionFailed(
      versionId,
      source.organization_id,
      `${howMany} of ${pieces.length} excerpts weren't saved: ${failures
        .map((f) => `posições ${f.de}-${f.ate} (${f.mensagem})`)
        .join("; ")}`,
    );
    return { tipo: "erro", detalhe: `trechos_nao_gravados:${howMany}` };
  }

  await markVersionReady(versionId, source.organization_id, recorded);
  await activateVersion({
    organizationId: source.organization_id,
    knowledgeSourceId: source.id,
    versionId,
  });

  return { tipo: "ok", versionId, chunks: recorded, contentHash: hashDoContent };
}




async function sourceDoEvent(row: EventRow): Promise<{
  fonte: FonteRow | null;
  motivo?: string;
}> {
  if (row.event_type === "knowledge_source.updated") {
    const sourceId = String(row.payload["knowledge_source_id"] ?? "");
    if (!sourceId) return { fonte: null, motivo: "evento_sem_knowledge_source_id" };
    const source = await loadSource(row.organization_id, sourceId);
    return { fonte: source, ...(source ? {} : { motivo: "fonte_nao_encontrada" }) };
  }



  const catalogWhole = row.payload["catalogo_inteiro"] === true;
  const hasProduct = String(row.payload["product_id"] ?? "") !== "";
  if (!hasProduct && !catalogWhole) return { fonte: null, motivo: "evento_sem_product_id" };
  const source = await ensureSourceOfCatalog(row.organization_id);


  return { fonte: source, ...(source ? {} : { motivo: "fonte_de_catalogo_indisponivel" }) };
}


async function ensureSourceOfCatalog(organizationId: string): Promise<FonteRow | null> {
  const admin = createAdminClient();

  const { data: existing } = await admin
    .from("ai_knowledge_sources")
    .select(COLUMNS_OF_SOURCE)
    .eq("organization_id", organizationId)
    .eq("source_type", "catalogo")
    .eq("is_active", true)
    .maybeSingle();
  if (existing) return existing as FonteRow;

  const { data: created, error } = await admin
    .from("ai_knowledge_sources")
    .insert({
      organization_id: organizationId,
      agent_id: null,
      source_type: "catalogo",
      name: "Product catalog",
      status: "ready",
      is_active: true,
      ingested_at: new Date().toISOString(),
      source_metadata: { criada_automaticamente: true, origem: "nuvemshop" },
    })
    .select(COLUMNS_OF_SOURCE)
    .single();

  if (error) {
    console.warn("[rag-indexer] não consegui criar a fonte de catálogo:", error.message);
    return null;
  }
  return created as FonteRow;
}

export async function processRagIndexer(row: EventRow): Promise<HandlerResult> {
  const consumerKey = "rag-indexer.v1";

  const lagMs = Date.now() - new Date(String(row.payload["created_at"] ?? row.created_at)).getTime();
  if (Number.isFinite(lagMs) && lagMs > LAG_WARN_MS) {
    console.warn(
      `[rag-indexer] atraso de ${Math.round(lagMs / 1000)}s no evento ${row.id} (${row.event_type})`,
    );
  }

  if (row.event_type !== "knowledge_source.updated" && row.event_type !== "nuvemshop.product_synced") {
    return { consumer_key: consumerKey, status: "skipped", detail: `evento_nao_tratado:${row.event_type}` };
  }

  try {
    const { fonte: source, motivo: reason } = await sourceDoEvent(row);
    if (!source) {
      return { consumer_key: consumerKey, status: "skipped", detail: reason ?? "fonte_indisponivel" };
    }
    if (!source.is_active || source.status === "archived") {
      return { consumer_key: consumerKey, status: "skipped", detail: "fonte_arquivada" };
    }



    const keyDebounce = `rag:debounce:${row.organization_id}:${source.id}:${row.event_type}`;
    if (!(await acquireDebounce(keyDebounce, DEBOUNCE_TTL_SEC))) {
      return { consumer_key: consumerKey, status: "skipped", detail: "debounced" };
    }


    const key = await resolverChaveDeEmbedding(row.organization_id, "embedding_indexar");
    if (!key) {
      await markSource(row.organization_id, source.id, {
        last_index_status: "sem_credencial",
        last_index_error:
          "An embedding key is missing for indexing. Add an OpenAI or OpenRouter key in AI › Credentials and this material goes in on its own.",
      });
      await warnInCentral(
        row.organization_id,
        source,
        `"${source.name}" hasn't entered the knowledge base yet`,
        "An embedding key is missing to prepare the material. Add one in AI › Credentials and indexing restarts on its own — nothing you sent was lost.",
      );


      return {
        consumer_key: consumerKey,
        status: "retry",
        detail: "sem_chave_de_embedding",
        retry_at: new Date(Date.now() + RETRY_WITHOUT_KEY_MS).toISOString(),
      };
    }

    await markSource(row.organization_id, source.id, { last_index_status: "indexando" });

    const result = await indexarFonte(source, key);

    if (result.tipo === "ok") {
      await markSource(row.organization_id, source.id, {
        last_index_status: "success",
        last_index_error: null,
        last_indexed_at: new Date().toISOString(),
        chunks_count: result.chunks,
        content_hash: result.contentHash,
      });
      return {
        consumer_key: consumerKey,
        status: "ok",
        detail: `source=${source.id} version=${result.versionId} excerpts=${result.chunks}`,
      };
    }

    if (result.tipo === "pulado") {


      await markSource(row.organization_id, source.id, {
        last_index_status: result.motivo === "sem_mudanca" ? "success" : null,
      });
      return { consumer_key: consumerKey, status: "skipped", detail: result.motivo };
    }

    if (result.tipo === "sem_chave") {
      return { consumer_key: consumerKey, status: "retry", detail: "sem_chave_de_embedding" };
    }

    await markSource(row.organization_id, source.id, {
      last_index_status: "failed",
      last_index_error: result.detalhe,
    });
    await warnInCentral(
      row.organization_id,
      source,
      `"${source.name}" didn't enter the knowledge base`,
      `The agent doesn't know what's in this material yet. Reason: ${result.detalhe}`,
    );
    return { consumer_key: consumerKey, status: "error", detail: result.detalhe };
  } catch (err) {


    if (err instanceof SemChaveDeEmbeddingError) {
      return { consumer_key: consumerKey, status: "retry", detail: "sem_chave_de_embedding" };
    }


    if (err instanceof FamiliaDaBaseIlegivelError) {
      return { consumer_key: consumerKey, status: "retry", detail: "familia_da_base_ilegivel" };
    }
    const detail = err instanceof Error ? err.message : String(err);
    console.error("[rag-indexer] erro não tratado:", detail);
    return { consumer_key: consumerKey, status: "error", detail: detail };
  }
}
