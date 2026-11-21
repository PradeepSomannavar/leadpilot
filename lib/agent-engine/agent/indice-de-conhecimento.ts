/**
 * ÍNDICE DA BASE DE CONHECIMENTO NO CONTEXTO (#4133, item 1) — a lista de
 * materiais que o modelo vê SEM passar por embedding.
 */
import type { Queryable } from "../queue/queue";
import { countPayloadTokens } from "../edge/crm/get-lead-context";
import { canonizarTipoDeFonte, rotuloDoTipo } from "@/lib/ai/rag/tipos-de-fonte";

/** Cabeçalho do bloco injetado no sufixo do prompt. */
const CABECALHO = "## Company knowledge base (document index)";

/** Instrução que acompanha o índice — é ela que ensina o id do `ler_documento`. */
const INSTRUCAO =
  "To read ONE whole document, call ler_documento with the id in brackets. The summary doesn't replace the text: if the answer depends on the content, read the document — don't make things up.";

/** Aviso que acompanha as linhas que ficaram sem resumo (degrau 3 do corte). */
const NOTA_SEM_RESUMO =
  "(the last lines go with only id and name — their summary didn't fit in this turn's budget)";

/** Sem materiais ativos, o bloco é omitido (ausência não custa token). */
export const SEM_MATERIAIS = "";

/**
 * Orçamento usado quando o knob do env não chegou (`knowledgeIndexMaxTokens`
 * é opcional no `InboundTurnKnobs`).
 */
export const ORCAMENTO_PADRAO_DO_INDICE = 600;

/** Teto do resumo na primeira tentativa (linha completa). */
export const RESUMO_MAX_CHARS = 140;
/** Teto do resumo quando o orçamento aperta (segunda tentativa). */
export const RESUMO_CURTO_MAX_CHARS = 60;
/** Vida do cache em processo. A invalidação real é a chave (ver cabeçalho). */
export const CACHE_TTL_MS = 60_000;
/** Teto de entradas do cache — descarta a mais antiga por inserção. */
export const CACHE_MAX_ENTRADAS = 100;

/** Uma linha do índice. `id` é o que o modelo cita em `ler_documento`. */
export interface MaterialDoIndice {
  id: string;
  nome: string;
  resumo: string;
}

interface FonteRow {
  id: string;
  name: string;
  source_type: string | null;
  updated_at: string | Date | null;
}

interface EntradaDeCache {
  bloco: string;
  criadaEm: number;
}

const cache = new Map<string, EntradaDeCache>();

/** Só para teste: zera o cache em processo entre casos. */
export function limparCacheDoIndiceDeConhecimento(): void {
  cache.clear();
}

/** Só para teste: quantas entradas o cache guarda hoje (prova do teto). */
export function tamanhoDoCacheDoIndiceDeConhecimento(): number {
  return cache.size;
}

/** Colapsa espaços/quebras e corta em `max` caracteres, com reticências declaradas. */
export function cortarTexto(texto: string, max: number): string {
  const limpo = texto.replace(/\s+/g, " ").trim();
  if (limpo.length <= max) return limpo;
  return `${limpo.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

/** Primeira linha com conteúdo de um texto (tira marcador de markdown e corta). */
export function primeiraLinhaUtil(texto: string, max: number): string {
  for (const linha of texto.split(/\r?\n/)) {
    const limpa = linha.replace(/^[\s>#*\-–—•]+/, "").trim();
    if (limpa !== "") return cortarTexto(limpa, max);
  }
  return "";
}

/**
 * O resumo de UM material — a única fonte da frase que vai ao índice. A ordem é
 * FAQ → primeiro trecho indexado → rótulo do tipo (ver cabeçalho do módulo).
 */
export function resumoDoMaterial(entrada: {
  tipo: string | null;
  perguntaDoFaq: string | null | undefined;
  primeiroTrecho: string | null | undefined;
  maxChars?: number;
}): string {
  const max = entrada.maxChars ?? RESUMO_MAX_CHARS;
  const pergunta = entrada.perguntaDoFaq?.trim();
  if (pergunta) return cortarTexto(pergunta, max);
  const trecho = entrada.primeiroTrecho ? primeiraLinhaUtil(entrada.primeiroTrecho, max) : "";
  if (trecho !== "") return trecho;
  return rotuloDoTipo(canonizarTipoDeFonte(entrada.tipo ?? "") ?? "documento");
}

/** Chave do cache: ids ordenados + `max(updated_at)` + orçamento. */
export function chaveDoCacheDoIndice(p: {
  organizationId: string;
  ids: readonly string[];
  maxUpdatedAt: number;
  budgetTokens: number;
}): string {
  return [
    p.organizationId,
    [...p.ids].sort().join(","),
    String(p.maxUpdatedAt),
    String(p.budgetTokens),
  ].join("|");
}

function montarBloco(
  linhas: readonly string[],
  rodape: string | null,
  temLinhasSemResumo: boolean,
): string {
  return [
    CABECALHO,
    INSTRUCAO,
    ...(temLinhasSemResumo ? [NOTA_SEM_RESUMO] : []),
    ...linhas,
    ...(rodape !== null ? [rodape] : []),
  ].join("\n");
}

function tokensDoBloco(bloco: string): number {
  return countPayloadTokens(bloco);
}

function rodapeDeFora(n: number): string {
  return `+${n} ${n === 1 ? "material" : "materiais"} outside the index — ask for it by name.`;
}

/**
 * Aplica o orçamento em DEGRAUS e devolve o bloco final (ver cabeçalho). O
 * último degrau nunca esconde um material:
 */
export function renderizarIndiceComOrcamento(
  materiais: readonly MaterialDoIndice[],
  budgetTokens: number,
): string {
  if (materiais.length === 0) return SEM_MATERIAIS;

  // 1 e 2 — tentativa inteira, com resumo completo e depois com resumo curto.
  for (const cap of [RESUMO_MAX_CHARS, RESUMO_CURTO_MAX_CHARS]) {
    const bloco = montarBloco(
      materiais.map((m) => `- [${m.id}] ${m.nome} — ${cortarTexto(m.resumo, cap)}`),
      null,
      false,
    );
    if (tokensDoBloco(bloco) <= budgetTokens) return bloco;
  }

  // 3 — guloso: primeiro a COBERTURA (id + nome, o que preserva o
  // `ler_documento` para todo material que couber) e, com o que sobrar, o resumo …
  const reservaDoRodape =
    countPayloadTokens(`${rodapeDeFora(materiais.length)}\n`) +
    countPayloadTokens(`${NOTA_SEM_RESUMO}\n`);
  const custo = (linha: string): number => countPayloadTokens(`${linha}\n`);
  const linhaCurta = (m: MaterialDoIndice): string => `- [${m.id}] ${m.nome}`;
  const linhaComResumo = (m: MaterialDoIndice): string =>
    `- [${m.id}] ${m.nome} — ${cortarTexto(m.resumo, RESUMO_CURTO_MAX_CHARS)}`;

  const linhas: string[] = [];
  const comResumoFlag: boolean[] = [];
  let usado = tokensDoBloco(montarBloco([], null, false));
  for (const material of materiais) {
    const passo = custo(linhaCurta(material));
    if (usado + passo + reservaDoRodape > budgetTokens) break;
    linhas.push(linhaCurta(material));
    comResumoFlag.push(false);
    usado += passo;
  }

  for (let i = 0; i < linhas.length; i += 1) {
    const material = materiais[i]!;
    const extra = custo(linhaComResumo(material)) - custo(linhas[i]!);
    if (usado + extra > budgetTokens) break;
    linhas[i] = linhaComResumo(material);
    comResumoFlag[i] = true;
    usado += extra;
  }

  // O `ceil` por linha é conservador, mas não exato: se ainda assim o bloco
  // passar do orçamento, sai a ÚLTIMA linha (nunca o aviso) até caber.
  const montarComCorte = (quantas: number): string =>
    montarBloco(
      linhas.slice(0, quantas),
      quantas < materiais.length ? rodapeDeFora(materiais.length - quantas) : null,
      comResumoFlag.slice(0, quantas).some((temResumo) => !temResumo),
    );
  let quantas = linhas.length;
  let bloco = montarComCorte(quantas);
  while (tokensDoBloco(bloco) > budgetTokens && quantas > 0) {
    quantas -= 1;
    bloco = montarComCorte(quantas);
  }
  if (tokensDoBloco(bloco) <= budgetTokens) return bloco;

  // Degrau final — orçamento mínimo: só o aviso, que nunca é omitido.
  return rodapeDeFora(materiais.length);
}

/** Uma consulta para todos os materiais: `distinct on` traz o primeiro de cada. */
async function lerPerguntasDoFaq(
  db: Queryable,
  organizationId: string,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const { rows } = await db.query<{ knowledge_source_id: string; question: string }>(
    `select distinct on (knowledge_source_id) knowledge_source_id, question
       from ai_faq_items
      where organization_id = $1 and knowledge_source_id::text = any($2::text[])
      order by knowledge_source_id, position, id`,
    [organizationId, ids],
  );
  return new Map(rows.map((r) => [r.knowledge_source_id, r.question]));
}

/** Uma consulta para todos os materiais: o primeiro trecho da versão ATIVA de cada. */
async function lerPrimeirosTrechos(
  db: Queryable,
  organizationId: string,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const { rows } = await db.query<{ knowledge_source_id: string; content: string }>(
    `select distinct on (c.knowledge_source_id) c.knowledge_source_id, c.content
       from ai_chunks c
       join ai_knowledge_sources s on s.id = c.knowledge_source_id
      where c.organization_id = $1 and s.organization_id = $1
        and c.knowledge_source_id::text = any($2::text[])
        and c.kb_version_id = s.active_kb_version_id
      order by c.knowledge_source_id, c.position, c.id`,
    [organizationId, ids],
  );
  return new Map(rows.map((r) => [r.knowledge_source_id, r.content]));
}

/** Materiais ATIVOS da organização, na ordem estável do índice (nome, id). */
async function lerFontes(
  db: Queryable,
  organizationId: string,
  ids: readonly string[],
): Promise<FonteRow[]> {
  const { rows } = await db.query<FonteRow>(
    `select id, name, source_type, updated_at
       from ai_knowledge_sources
      where organization_id = $1 and id::text = any($2::text[]) and is_active = true
      order by name, id`,
    [organizationId, ids],
  );
  return [...rows].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1,
  );
}

function maiorUpdatedAt(fontes: readonly FonteRow[]): number {
  let maior = 0;
  for (const fonte of fontes) {
    const ms = fonte.updated_at === null ? Number.NaN : new Date(fonte.updated_at).getTime();
    if (Number.isFinite(ms) && ms > maior) maior = ms;
  }
  return maior;
}

function guardarNoCache(chave: string, bloco: string, agora: number): void {
  cache.delete(chave);
  cache.set(chave, { bloco, criadaEm: agora });
  while (cache.size > CACHE_MAX_ENTRADAS) {
    const maisAntiga = cache.keys().next().value;
    if (maisAntiga === undefined) break;
    cache.delete(maisAntiga);
  }
}

/**
 * O bloco do índice, pronto para o sufixo do prompt. Vazio (`''`) quando o
 * agente não tem material ativo — quem chama não injeta bloco vazio.
 */
export async function buildKnowledgeIndexBlock(
  db: Queryable,
  organizationId: string,
  sourceIds: readonly string[],
  budgetTokens: number,
  opcoes?: { agora?: () => number },
): Promise<string> {
  const ids = [
    ...new Set(
      sourceIds.filter((s) => typeof s === "string" && s.trim() !== "").map((s) => s.trim()),
    ),
  ].sort();
  if (ids.length === 0) return SEM_MATERIAIS;

  const fontes = await lerFontes(db, organizationId, ids);
  if (fontes.length === 0) return SEM_MATERIAIS;

  const chave = chaveDoCacheDoIndice({
    organizationId,
    ids,
    maxUpdatedAt: maiorUpdatedAt(fontes),
    budgetTokens,
  });
  const agora = (opcoes?.agora ?? Date.now)();
  const emCache = cache.get(chave);
  if (emCache !== undefined && agora - emCache.criadaEm < CACHE_TTL_MS) return emCache.bloco;

  const [perguntas, trechos] = await Promise.all([
    lerPerguntasDoFaq(
      db,
      organizationId,
      fontes.map((f) => f.id),
    ),
    lerPrimeirosTrechos(
      db,
      organizationId,
      fontes.map((f) => f.id),
    ),
  ]);
  const materiais = fontes.map<MaterialDoIndice>((fonte) => ({
    id: fonte.id,
    nome: fonte.name,
    resumo: resumoDoMaterial({
      tipo: fonte.source_type,
      perguntaDoFaq: perguntas.get(fonte.id),
      primeiroTrecho: trechos.get(fonte.id),
    }),
  }));
  const bloco = renderizarIndiceComOrcamento(materiais, budgetTokens);
  if (bloco !== SEM_MATERIAIS) guardarNoCache(chave, bloco, agora);
  return bloco;
}
