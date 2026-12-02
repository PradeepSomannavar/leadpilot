
import type { Queryable } from "../queue/queue";
import { countPayloadTokens } from "../edge/crm/get-lead-context";
import { canonizarTipoDeFonte, rotuloDoTipo } from "@/lib/ai/rag/tipos-de-fonte";


const HEADER = "## Company knowledge base (document index)";


const INSTRUCTION =
  "To read ONE whole document, call ler_documento with the id in brackets. The summary doesn't replace the text: if the answer depends on the content, read the document — don't make things up.";


const NOTE_WITHOUT_SUMMARY =
  "(the last lines go with only id and name — their summary didn't fit in this turn's budget)";


export const SEM_MATERIAIS = "";


export const ORCAMENTO_PADRAO_DO_INDICE = 600;


export const RESUMO_MAX_CHARS = 140;

export const RESUMO_CURTO_MAX_CHARS = 60;

export const CACHE_TTL_MS = 60_000;

export const CACHE_MAX_ENTRADAS = 100;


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


export function limparCacheDoIndiceDeConhecimento(): void {
  cache.clear();
}


export function tamanhoDoCacheDoIndiceDeConhecimento(): number {
  return cache.size;
}


export function cortarTexto(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}


export function primeiraLinhaUtil(textLocal: string, max: number): string {
  for (const row of textLocal.split(/\r?\n/)) {
    const cleanLocal = row.replace(/^[\s>#*\-–—•]+/, "").trim();
    if (cleanLocal !== "") return cortarTexto(cleanLocal, max);
  }
  return "";
}


export function resumoDoMaterial(input: {
  tipo: string | null;
  perguntaDoFaq: string | null | undefined;
  primeiroTrecho: string | null | undefined;
  maxChars?: number;
}): string {
  const max = input.maxChars ?? RESUMO_MAX_CHARS;
  const questionLocal = input.perguntaDoFaq?.trim();
  if (questionLocal) return cortarTexto(questionLocal, max);
  const excerpt = input.primeiroTrecho ? primeiraLinhaUtil(input.primeiroTrecho, max) : "";
  if (excerpt !== "") return excerpt;
  return rotuloDoTipo(canonizarTipoDeFonte(input.tipo ?? "") ?? "documento");
}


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

function buildBlock(
  rowsLocal: readonly string[],
  footer: string | null,
  hasRowsWithoutSummary: boolean,
): string {
  return [
    HEADER,
    INSTRUCTION,
    ...(hasRowsWithoutSummary ? [NOTE_WITHOUT_SUMMARY] : []),
    ...rowsLocal,
    ...(footer !== null ? [footer] : []),
  ].join("\n");
}

function tokensOfBlock(block: string): number {
  return countPayloadTokens(block);
}

function footerOfOutside(n: number): string {
  return `+${n} ${n === 1 ? "material" : "materiais"} outside the index — ask for it by name.`;
}


export function renderizarIndiceComOrcamento(
  materials: readonly MaterialDoIndice[],
  budgetTokens: number,
): string {
  if (materials.length === 0) return SEM_MATERIAIS;


  for (const cap of [RESUMO_MAX_CHARS, RESUMO_CURTO_MAX_CHARS]) {
    const blockLocal = buildBlock(
      materials.map((m) => `- [${m.id}] ${m.nome} — ${cortarTexto(m.resumo, cap)}`),
      null,
      false,
    );
    if (tokensOfBlock(blockLocal) <= budgetTokens) return blockLocal;
  }



  const fallbackOfFooter =
    countPayloadTokens(`${footerOfOutside(materials.length)}\n`) +
    countPayloadTokens(`${NOTE_WITHOUT_SUMMARY}\n`);
  const cost = (rowLocal: string): number => countPayloadTokens(`${rowLocal}\n`);
  const rowShort = (m: MaterialDoIndice): string => `- [${m.id}] ${m.nome}`;
  const rowWithSummary = (m: MaterialDoIndice): string =>
    `- [${m.id}] ${m.nome} — ${cortarTexto(m.resumo, RESUMO_CURTO_MAX_CHARS)}`;

  const rowsLocal2: string[] = [];
  const withSummaryFlag: boolean[] = [];
  let used = tokensOfBlock(buildBlock([], null, false));
  for (const material of materials) {
    const step = cost(rowShort(material));
    if (used + step + fallbackOfFooter > budgetTokens) break;
    rowsLocal2.push(rowShort(material));
    withSummaryFlag.push(false);
    used += step;
  }

  for (let i = 0; i < rowsLocal2.length; i += 1) {
    const material = materials[i]!;
    const extra = cost(rowWithSummary(material)) - cost(rowsLocal2[i]!);
    if (used + extra > budgetTokens) break;
    rowsLocal2[i] = rowWithSummary(material);
    withSummaryFlag[i] = true;
    used += extra;
  }



  const buildWithCut = (howMany: number): string =>
    buildBlock(
      rowsLocal2.slice(0, howMany),
      howMany < materials.length ? footerOfOutside(materials.length - howMany) : null,
      withSummaryFlag.slice(0, howMany).some((hasSummary) => !hasSummary),
    );
  let howManyLocal = rowsLocal2.length;
  let blockLocal2 = buildWithCut(howManyLocal);
  while (tokensOfBlock(blockLocal2) > budgetTokens && howManyLocal > 0) {
    howManyLocal -= 1;
    blockLocal2 = buildWithCut(howManyLocal);
  }
  if (tokensOfBlock(blockLocal2) <= budgetTokens) return blockLocal2;


  return footerOfOutside(materials.length);
}


async function readQuestionsOfFaq(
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


async function readFirstExcerpts(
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


async function readSources(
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

function largestUpdatedAt(sources: readonly FonteRow[]): number {
  let largest = 0;
  for (const source of sources) {
    const ms = source.updated_at === null ? Number.NaN : new Date(source.updated_at).getTime();
    if (Number.isFinite(ms) && ms > largest) largest = ms;
  }
  return largest;
}

function storeInCache(key: string, blockLocal3: string, nowLocal: number): void {
  cache.delete(key);
  cache.set(key, { bloco: blockLocal3, criadaEm: nowLocal });
  while (cache.size > CACHE_MAX_ENTRADAS) {
    const moreOldest = cache.keys().next().value;
    if (moreOldest === undefined) break;
    cache.delete(moreOldest);
  }
}


export async function buildKnowledgeIndexBlock(
  db: Queryable,
  organizationId: string,
  sourceIds: readonly string[],
  budgetTokens: number,
  options?: { agora?: () => number },
): Promise<string> {
  const ids = [
    ...new Set(
      sourceIds.filter((s) => typeof s === "string" && s.trim() !== "").map((s) => s.trim()),
    ),
  ].sort();
  if (ids.length === 0) return SEM_MATERIAIS;

  const sourcesLocal = await readSources(db, organizationId, ids);
  if (sourcesLocal.length === 0) return SEM_MATERIAIS;

  const keyLocal = chaveDoCacheDoIndice({
    organizationId,
    ids,
    maxUpdatedAt: largestUpdatedAt(sourcesLocal),
    budgetTokens,
  });
  const nowLocal2 = (options?.agora ?? Date.now)();
  const inCache = cache.get(keyLocal);
  if (inCache !== undefined && nowLocal2 - inCache.criadaEm < CACHE_TTL_MS) return inCache.bloco;

  const [questions, excerpts] = await Promise.all([
    readQuestionsOfFaq(
      db,
      organizationId,
      sourcesLocal.map((f) => f.id),
    ),
    readFirstExcerpts(
      db,
      organizationId,
      sourcesLocal.map((f) => f.id),
    ),
  ]);
  const materialsLocal = sourcesLocal.map<MaterialDoIndice>((sourceLocal) => ({
    id: sourceLocal.id,
    nome: sourceLocal.name,
    resumo: resumoDoMaterial({
      tipo: sourceLocal.source_type,
      perguntaDoFaq: questions.get(sourceLocal.id),
      primeiroTrecho: excerpts.get(sourceLocal.id),
    }),
  }));
  const blockLocal4 = renderizarIndiceComOrcamento(materialsLocal, budgetTokens);
  if (blockLocal4 !== SEM_MATERIAIS) storeInCache(keyLocal, blockLocal4, nowLocal2);
  return blockLocal4;
}
