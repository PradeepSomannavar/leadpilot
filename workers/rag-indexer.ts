/** O INDEXADOR — transforma o material do tenant em trechos buscáveis. */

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
/** Sem chave, o evento volta daqui a uma hora. Tempo de alguém cadastrar. */
const RETRY_SEM_CHAVE_MS = 60 * 60 * 1000;

// Tipos

interface FonteRow {
  id: string;
  organization_id: string;
  agent_id: string | null;
  source_type: string;
  name: string;
  status: string;
  is_active: boolean;
  source_metadata: Record<string, unknown> | null;
  /** Hash do conteúdo indexado por último — base do pulo incremental (0409). */
  content_hash: string | null;
  last_index_status: string | null;
  active_kb_version_id: string | null;
}

/** As colunas de `FonteRow` — um só lugar para as três leituras da fonte. */
const COLUNAS_DA_FONTE =
  "id, organization_id, agent_id, source_type, name, status, is_active, source_metadata, content_hash, last_index_status, active_kb_version_id";

/** Um pedaço pronto para virar vetor. */
interface Pedaco {
  content: string;
  metadata: Record<string, unknown>;
}

type Resultado =
  | { tipo: "ok"; versionId: string; chunks: number; contentHash: string }
  | { tipo: "pulado"; motivo: string }
  | { tipo: "erro"; detalhe: string }
  | { tipo: "sem_chave" };

// Leitura

async function carregarFonte(
  organizationId: string,
  sourceId: string,
): Promise<FonteRow | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("ai_knowledge_sources")
    .select(COLUNAS_DA_FONTE)
    .eq("id", sourceId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  return (data as FonteRow | null) ?? null;
}

/**
 * Marca o estado da fonte. Fire-and-forget de propósito: perder o carimbo é
 * ruim, abortar a indexação por causa dele seria pior.
 */
async function marcarFonte(
  organizationId: string,
  sourceId: string,
  campos: Record<string, unknown>,
): Promise<void> {
  try {
    const admin = createAdminClient();
    await admin
      .from("ai_knowledge_sources")
      .update(campos)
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

/**
 * Abre o aviso na Central. Sem `on conflict`: um aviso por tentativa é
 * ruidoso demais, então só abre quando não há um ABERTO para a mesma fonte.
 */
async function avisarNaCentral(
  organizationId: string,
  fonte: FonteRow,
  titulo: string,
  corpo: string,
): Promise<void> {
  try {
    const admin = createAdminClient();
    const { data: jaAberto } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("kind", "conhecimento_nao_indexado")
      .eq("ref_id", fonte.id)
      .is("resolved_at", null)
      .maybeSingle();
    if (jaAberto) return;

    await admin.from("agent_inbox_items").insert({
      organization_id: organizationId,
      kind: "conhecimento_nao_indexado",
      severity: "warn",
      title: titulo,
      body: corpo,
      ref_kind: "ai_knowledge_source",
      ref_id: fonte.id,
    });
  } catch (err) {
    console.warn(
      "[rag-indexer] não consegui abrir o aviso na Central",
      err instanceof Error ? err.message : String(err),
    );
  }
}

// Montagem dos pedaços, por tipo de material

/**
 * FAQ: **um chunk por par pergunta/resposta**. A unidade de recuperação é a
 * resposta inteira;
 */
async function pedacosDeFaq(fonte: FonteRow): Promise<Pedaco[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("ai_faq_items")
    .select("question, answer, position")
    .eq("organization_id", fonte.organization_id)
    .eq("knowledge_source_id", fonte.id)
    .order("position", { ascending: true });

  if (error) throw new Error(`itens_da_faq: ${error.message}`);

  const pedacos: Pedaco[] = [];
  for (const it of (data ?? []) as Array<{ question: string; answer: string }>) {
    const texto = `Question: ${it.question}
Answer: ${it.answer}`;
    for (const c of chunkText(texto)) {
      pedacos.push({ content: c, metadata: { source_type: "faq", pergunta: it.question } });
    }
  }
  return pedacos;
}

/** Documento: baixa o arquivo do Storage, extrai o texto e chunka. */
async function pedacosDeDocumento(fonte: FonteRow): Promise<Pedaco[]> {
  const meta = (fonte.source_metadata ?? {}) as {
    blob_path?: string;
    filename?: string;
    ext?: string;
  };
  const blobPath = meta.blob_path;
  if (!blobPath) throw new ErroDeExtracao("the source doesn't point to any file");

  const { texto, extensao } = await extrairTextoDoArquivo(blobPath, meta.ext);
  return chunkText(texto, { maxChars: 1600, overlapChars: 200 }).map((c) => ({
    content: c,
    metadata: {
      source_type: "documento",
      arquivo: meta.filename ?? blobPath.split("/").pop() ?? "documento",
      extensao,
    },
  }));
}

/** Catálogo: os produtos já sincronizados desta organização. */
async function pedacosDeCatalogo(fonte: FonteRow): Promise<Pedaco[]> {
  // SEMPRE a loja INTEIRA, e isso é o invariante desta fonte: cada indexação
  // publica uma versão nova que substitui a anterior, e a busca só enxerga a …
  const produtos = await listarCatalogoDaLoja(fonte.organization_id);

  const pedacos: Pedaco[] = [];
  for (const p of produtos) {
    for (const c of chunkText(formatProductForRag(p))) {
      pedacos.push({
        content: c,
        metadata: { source_type: "catalogo", product_id: String((p as { id?: unknown }).id ?? "") },
      });
    }
  }
  return pedacos;
}

/** O catálogo inteiro, para a carga inicial de uma loja recém-conectada. */
/** 10 páginas de 200 = 2 mil produtos. Ver o porquê do teto acima. */
const TETO_DE_PAGINAS = 10;

/** Trechos por chamada de embedding. */
const TRECHOS_POR_LOTE = 100;

async function listarCatalogoDaLoja(organizationId: string): Promise<NuvemshopProduct[]> {
  const creds = await credenciaisDaLoja(organizationId);
  if (!creds) {
    console.warn("[rag-indexer] loja não conectada para a org", organizationId);
    return [];
  }
  const client = new NuvemshopApiClient({
    storeId: creds.storeId,
    accessToken: creds.accessToken,
  });
  const todos: NuvemshopProduct[] = [];
  for (let pagina = 1; pagina <= TETO_DE_PAGINAS; pagina += 1) {
    let lote: NuvemshopProduct[];
    try {
      lote = await client.get<NuvemshopProduct[]>(`/products?per_page=200&page=${pagina}`);
    } catch (err) {
      // ERRO SOBE, e não `break`.
      throw new Error(
        `incomplete catalog: page ${pagina} failed (${err instanceof Error ? err.message : String(err)})`,
      );
    }
    if (!Array.isArray(lote) || lote.length === 0) return todos;
    todos.push(...lote);
    if (lote.length < 200) return todos;
  }
  // Chegou ao teto com a página cheia: há mais loja do que esta carga alcança.
  throw new Error(
    `catalog larger than this load's cap: ${todos.length} products in ${TETO_DE_PAGINAS} pages. A store this size needs a load with a cursor between runs.`,
  );
}

async function credenciaisDaLoja(
  organizationId: string,
): Promise<{ accessToken: string; storeId: string } | null> {
  const admin = createAdminClient();

  const { data, error } = await admin
    .from("tenant_integrations")
    .select("id, organization_id, provider, store_metadata, oauth_access_token_encrypted")
    .eq("organization_id", organizationId)
    .eq("provider", "nuvemshop")
    // `healthy`, e não `active`: o CHECK de `tenant_integrations` aceita
    // connecting | healthy | token_expired | scope_missing | disconnected |
    // rate_limited | error. `active` NUNCA existiu, então este filtro devolvia
    // zero linhas para toda organização — e, com credencial nula, o catálogo
    // não tinha como ser lido nem que todo o resto estivesse certo.
    .eq("status", "healthy")
    .maybeSingle();

  if (error || !data) return null;

  const meta = (data as { store_metadata: Record<string, unknown> | null }).store_metadata ?? {};
  const storeId = String(meta["store_id"] ?? meta["id"] ?? "");
  if (!storeId) return null;

  // `fn_decrypt_oauth(ciphertext bytea)` — UM argumento, e é o texto cifrado.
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

// O ciclo de uma fonte

/** Indexa UMA fonte, do zero, numa versão nova. */
export async function indexarFonte(
  fonte: FonteRow,
  chave: ChaveDeEmbedding,
): Promise<Resultado> {
  const tipo = canonizarTipoDeFonte(fonte.source_type);
  if (tipo === null) {
    return { tipo: "erro", detalhe: `tipo_de_material_desconhecido:${fonte.source_type}` };
  }

  let pedacos: Pedaco[];
  try {
    switch (tipo) {
      case "faq":
        pedacos = await pedacosDeFaq(fonte);
        break;
      case "documento":
        pedacos = await pedacosDeDocumento(fonte);
        break;
      case "catalogo":
        pedacos = await pedacosDeCatalogo(fonte);
        break;
      case "conversas":
        // A ingestão anonimizada tem pipeline próprio (cron
        // `kb-conversations-batch`), que embeda e grava por conta.
        return { tipo: "pulado", motivo: "conversas_tem_pipeline_proprio" };
    }
  } catch (err) {
    if (err instanceof ErroDeExtracao) {
      // A mensagem é a chave estável; a causa mora em `detalhe`.
      return {
        tipo: "erro",
        detalhe: err.detalhe ? `${err.message} (${err.detalhe})` : err.message,
      };
    }
    return { tipo: "erro", detalhe: err instanceof Error ? err.message : String(err) };
  }

  if (pedacos.length === 0) {
    return { tipo: "pulado", motivo: "sem_conteudo_para_indexar" };
  }

  // Se o conteúdo NÃO mudou, já está `success` e a versão ativa foi indexada com
  // o MESMO modelo de embedding, não há nada a fazer — e "Preparar tudo" deixa de …
  const modelo = modeloDeEmbedding(chave.provedor);
  const hashDoConteudo = computeContentHash(pedacos.map((p) => p.content).join("\n---\n"));
  if (
    fonte.content_hash === hashDoConteudo &&
    fonte.last_index_status === "success" &&
    fonte.active_kb_version_id !== null
  ) {
    const { data: versaoAtiva } = await createAdminClient()
      .from("ai_knowledge_versions")
      .select("embedding_model")
      .eq("id", fonte.active_kb_version_id)
      .eq("organization_id", fonte.organization_id)
      .maybeSingle();
    if ((versaoAtiva as { embedding_model?: string } | null)?.embedding_model === modelo) {
      return { tipo: "pulado", motivo: "sem_mudanca" };
    }
  }

  const { versionId, versionNumber } = await createKnowledgeVersion({
    organizationId: fonte.organization_id,
    knowledgeSourceId: fonte.id,
    agentId: fonte.agent_id,
    sourceType: tipo,
    embeddingModel: modelo,
  });

  console.warn(
    `[rag-indexer] "${fonte.name}" → versão ${versionNumber} (${versionId}), ${pedacos.length} trecho(s)`,
  );

  const admin = createAdminClient();
  let gravados = 0;
  // Trecho que não gravou NÃO pode seguir para a ativação: a versão fica
  // incompleta e a anterior — que funciona — é quem deve continuar no ar.
  const falhas: Array<{ de: number; ate: number; mensagem: string }> = [];

  // EM LOTES, e nao um-a-um. O laco sequencial era o teto real da indexacao:
  for (let inicio = 0; inicio < pedacos.length; inicio += TRECHOS_POR_LOTE) {
    const lote = pedacos.slice(inicio, inicio + TRECHOS_POR_LOTE);

    let embeddings: number[][];
    try {
      // `chave` ja resolvida: sem isto, um documento de 200 trechos decifraria a
      // credencial 200 vezes.
      const r = await embedTexts(
        lote.map((p) => p.content),
        { organizationId: fonte.organization_id, chave },
      );
      embeddings = r.embeddings;
    } catch (err) {
      const detalhe = err instanceof Error ? err.message : String(err);
      // A FAIXA, não `inicio`: em lote não se sabe qual trecho o provedor
      // recusou, e este texto aparece para o cliente no cartão da fonte. …
      const faixa = `${inicio}-${inicio + lote.length - 1}`;
      await markVersionFailed(versionId, fonte.organization_id, `embed@lote ${faixa}: ${detalhe}`);
      return { tipo: "erro", detalhe: `embedding failed in batch ${faixa}: ${detalhe}` };
    }

    const linhas = lote.map((p, j) => ({
      organization_id: fonte.organization_id,
      kb_version_id: versionId,
      knowledge_source_id: fonte.id,
      position: inicio + j,
      content: p.content,
      content_hash: computeContentHash(p.content),
      token_count: estimateTokens(p.content),
      embedding: embeddings[j] as unknown as string,
      metadata: p.metadata,
    }));

    const { error: upErr } = await admin.from("ai_chunks").upsert(
      linhas,
      // A constraint que EXISTE e `ai_chunks_position_unique`
      // (knowledge_source_id, kb_version_id, position).
      { onConflict: "knowledge_source_id,kb_version_id,position", ignoreDuplicates: true },
    );

    if (upErr) {
      // O lote e atomico: se deu erro, nenhuma linha dele entrou.
      falhas.push({ de: inicio, ate: inicio + linhas.length - 1, mensagem: upErr.message });
    } else {
      gravados += linhas.length;
    }
  }

  if (gravados === 0) {
    await markVersionFailed(versionId, fonte.organization_id, "no excerpt saved");
    return { tipo: "erro", detalhe: "nenhum_trecho_gravado" };
  }

  if (falhas.length > 0) {
    const quantos = falhas.reduce((soma, f) => soma + (f.ate - f.de + 1), 0);
    await markVersionFailed(
      versionId,
      fonte.organization_id,
      `${quantos} of ${pedacos.length} excerpts weren't saved: ${falhas
        .map((f) => `posições ${f.de}-${f.ate} (${f.mensagem})`)
        .join("; ")}`,
    );
    return { tipo: "erro", detalhe: `trechos_nao_gravados:${quantos}` };
  }

  await markVersionReady(versionId, fonte.organization_id, gravados);
  await activateVersion({
    organizationId: fonte.organization_id,
    knowledgeSourceId: fonte.id,
    versionId,
  });

  return { tipo: "ok", versionId, chunks: gravados, contentHash: hashDoConteudo };
}

// Entrada do dispatcher

/** Resolve QUAL fonte o evento nomeia. */
async function fonteDoEvento(row: EventRow): Promise<{
  fonte: FonteRow | null;
  motivo?: string;
}> {
  if (row.event_type === "knowledge_source.updated") {
    const sourceId = String(row.payload["knowledge_source_id"] ?? "");
    if (!sourceId) return { fonte: null, motivo: "evento_sem_knowledge_source_id" };
    const fonte = await carregarFonte(row.organization_id, sourceId);
    return { fonte, ...(fonte ? {} : { motivo: "fonte_nao_encontrada" }) };
  }

  // nuvemshop.product_synced — o evento diz O QUE mudou, não o que indexar:
  // a reindexação é sempre da loja inteira (ver `pedacosDeCatalogo`).
  const catalogoInteiro = row.payload["catalogo_inteiro"] === true;
  const temProduto = String(row.payload["product_id"] ?? "") !== "";
  if (!temProduto && !catalogoInteiro) return { fonte: null, motivo: "evento_sem_product_id" };
  const fonte = await garantirFonteDeCatalogo(row.organization_id);
  // `indexarFonte` cria uma versão com os pedaços que receber e a ATIVA, e
  // `activateVersion` desliga a anterior;
  return { fonte, ...(fonte ? {} : { motivo: "fonte_de_catalogo_indisponivel" }) };
}

/** A fonte de catálogo da organização, criada na primeira sincronização. */
async function garantirFonteDeCatalogo(organizationId: string): Promise<FonteRow | null> {
  const admin = createAdminClient();

  const { data: existente } = await admin
    .from("ai_knowledge_sources")
    .select(COLUNAS_DA_FONTE)
    .eq("organization_id", organizationId)
    .eq("source_type", "catalogo")
    .eq("is_active", true)
    .maybeSingle();
  if (existente) return existente as FonteRow;

  const { data: criada, error } = await admin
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
    .select(COLUNAS_DA_FONTE)
    .single();

  if (error) {
    console.warn("[rag-indexer] não consegui criar a fonte de catálogo:", error.message);
    return null;
  }
  return criada as FonteRow;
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
    const { fonte, motivo } = await fonteDoEvento(row);
    if (!fonte) {
      return { consumer_key: consumerKey, status: "skipped", detail: motivo ?? "fonte_indisponivel" };
    }
    if (!fonte.is_active || fonte.status === "archived") {
      return { consumer_key: consumerKey, status: "skipped", detail: "fonte_arquivada" };
    }

    // Debounce por FONTE (antes era por agente): duas edições seguidas do mesmo
    // material coalescem, e materiais diferentes não se atrapalham.
    const chaveDebounce = `rag:debounce:${row.organization_id}:${fonte.id}:${row.event_type}`;
    if (!(await acquireDebounce(chaveDebounce, DEBOUNCE_TTL_SEC))) {
      return { consumer_key: consumerKey, status: "skipped", detail: "debounced" };
    }

    // A chave é resolvida UMA vez por indexação — não uma vez por trecho.
    const chave = await resolverChaveDeEmbedding(row.organization_id, "embedding_indexar");
    if (!chave) {
      await marcarFonte(row.organization_id, fonte.id, {
        last_index_status: "sem_credencial",
        last_index_error:
          "An embedding key is missing for indexing. Add an OpenAI or OpenRouter key in AI › Credentials and this material goes in on its own.",
      });
      await avisarNaCentral(
        row.organization_id,
        fonte,
        `"${fonte.name}" hasn't entered the knowledge base yet`,
        "An embedding key is missing to prepare the material. Add one in AI › Credentials and indexing restarts on its own — nothing you sent was lost.",
      );
      // `retry` e não `skipped`: o drain conta `skipped` como sucesso e marca o
      // evento consumido para sempre.
      return {
        consumer_key: consumerKey,
        status: "retry",
        detail: "sem_chave_de_embedding",
        retry_at: new Date(Date.now() + RETRY_SEM_CHAVE_MS).toISOString(),
      };
    }

    await marcarFonte(row.organization_id, fonte.id, { last_index_status: "indexando" });

    const resultado = await indexarFonte(fonte, chave);

    if (resultado.tipo === "ok") {
      await marcarFonte(row.organization_id, fonte.id, {
        last_index_status: "success",
        last_index_error: null,
        last_indexed_at: new Date().toISOString(),
        chunks_count: resultado.chunks,
        content_hash: resultado.contentHash,
      });
      return {
        consumer_key: consumerKey,
        status: "ok",
        detail: `source=${fonte.id} version=${resultado.versionId} excerpts=${resultado.chunks}`,
      };
    }

    if (resultado.tipo === "pulado") {
      // Não é falha. `sem_mudanca` RESTAURA o `success` (o material já estava
      // pronto e continua pronto — limpar para null o faria parecer "nunca …
      await marcarFonte(row.organization_id, fonte.id, {
        last_index_status: resultado.motivo === "sem_mudanca" ? "success" : null,
      });
      return { consumer_key: consumerKey, status: "skipped", detail: resultado.motivo };
    }

    if (resultado.tipo === "sem_chave") {
      return { consumer_key: consumerKey, status: "retry", detail: "sem_chave_de_embedding" };
    }

    await marcarFonte(row.organization_id, fonte.id, {
      last_index_status: "failed",
      last_index_error: resultado.detalhe,
    });
    await avisarNaCentral(
      row.organization_id,
      fonte,
      `"${fonte.name}" didn't enter the knowledge base`,
      `The agent doesn't know what's in this material yet. Reason: ${resultado.detalhe}`,
    );
    return { consumer_key: consumerKey, status: "error", detail: resultado.detalhe };
  } catch (err) {
    // O worker NUNCA lança: quem chama é o drain, e uma exceção aqui derrubaria
    // o lote inteiro de eventos.
    if (err instanceof SemChaveDeEmbeddingError) {
      return { consumer_key: consumerKey, status: "retry", detail: "sem_chave_de_embedding" };
    }
    // Sem saber a família, indexar com qualquer chave pode ativar uma versão da
    // OUTRA família. Nada é indexado; o evento volta quando o banco responder.
    if (err instanceof FamiliaDaBaseIlegivelError) {
      return { consumer_key: consumerKey, status: "retry", detail: "familia_da_base_ilegivel" };
    }
    const detalhe = err instanceof Error ? err.message : String(err);
    console.error("[rag-indexer] erro não tratado:", detalhe);
    return { consumer_key: consumerKey, status: "error", detail: detalhe };
  }
}
