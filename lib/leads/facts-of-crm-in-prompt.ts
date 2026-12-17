
import { scrubMessage } from '@/lib/sentry/scrub';


export const MAX_CLASSIFIER_PIPELINES = 3;

export const MAX_STAGES_PER_PIPELINE = 2;

export const MAX_CLASSIFIER_LABELS = 8;

export const MAX_NAME_CHARACTERS = 40;

export const MAX_FACT_CHARACTERS = 600;


export const PROMPT_FACTS_HEADER =
  'This contact\'s CRM facts (OPEN deal and tags — context to decide the intent, NOT what to classify):';


export interface PipelineWithOpenDeal {
  funil: string;
  etapas: string[];
}


export interface CrmFacts {
  funis: PipelineWithOpenDeal[];
  etiquetas: string[];

  funisOmitidos: number;

  etiquetasOmitidas: number;
}


export interface CrmFactsRead {
  fatos: CrmFacts;
  motivo: 'contato_inexistente' | 'falha_na_leitura' | null;
}


export interface OpenDealRow {
  funil: string | null;
  etapa: string | null;
}


export const EMPTY_FACTS: CrmFacts = {
  funis: [],
  etiquetas: [],
  funisOmitidos: 0,
  etiquetasOmitidas: 0,
};


export function normalizeName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const clean = scrubMessage(raw.replace(/\s+/g, ' ').trim());
  if (clean === '') return '';
  return clean.length > MAX_NAME_CHARACTERS
    ? `${clean.slice(0, MAX_NAME_CHARACTERS - 1)}…`
    : clean;
}


function keyOfTag(tag: string): string {
  return tag.trim().toLowerCase();
}


export function buildCrmFacts(
  deals: readonly OpenDealRow[],
  tagsRaw: readonly unknown[] | null | undefined,
): CrmFacts {
  const byPipeline = new Map<string, { funil: string; etapas: Set<string> }>();
  for (const row of deals) {
    const pipeline = normalizeName(row?.funil);
    if (pipeline === '') continue;
    const current = byPipeline.get(pipeline) ?? { funil: pipeline, etapas: new Set<string>() };
    const stage = normalizeName(row?.etapa);
    if (stage !== '') current.etapas.add(stage);
    byPipeline.set(pipeline, current);
  }

  const pipelines = [...byPipeline.values()]
    .map((f) => ({ funil: f.funil, etapas: [...f.etapas].sort((a, b) => a.localeCompare(b, 'pt-BR')) }))
    .sort((a, b) => a.funil.localeCompare(b.funil, 'pt-BR'));

  const tags: string[] = [];
  const seenItems = new Set<string>();
  for (const raw of tagsRaw ?? []) {
    const tag = normalizeName(raw);
    if (tag === '') continue;
    const key = keyOfTag(tag);
    if (seenItems.has(key)) continue;
    seenItems.add(key);
    tags.push(tag);
  }
  tags.sort((a, b) => a.localeCompare(b, 'pt-BR'));

  return {
    funis: pipelines.slice(0, MAX_CLASSIFIER_PIPELINES).map((f) => ({
      funil: f.funil,
      etapas: f.etapas.slice(0, MAX_STAGES_PER_PIPELINE),
    })),
    etiquetas: tags.slice(0, MAX_CLASSIFIER_LABELS),
    funisOmitidos: Math.max(0, pipelines.length - MAX_CLASSIFIER_PIPELINES),
    etiquetasOmitidas: Math.max(0, tags.length - MAX_CLASSIFIER_LABELS),
  };
}


export function hasCrmFacts(facts: CrmFacts | null | undefined): facts is CrmFacts {
  if (!facts) return false;
  return facts.funis.length > 0 || facts.etiquetas.length > 0;
}


export function formatCrmFacts(facts: CrmFacts | null | undefined): string {
  if (!hasCrmFacts(facts)) return '';

  const rows: string[] = [];
  for (const f of facts.funis) {
    const stages = f.etapas.length > 0 ? `, etapa ${f.etapas.map((e) => `"${e}"`).join(' / ')}` : '';
    rows.push(`- Pipeline "${f.funil}"${stages}: OPEN deal`);
  }
  if (facts.etiquetas.length > 0) {
    rows.push(`- Contact's tags: ${facts.etiquetas.join(', ')}`);
  }

  const omitted: string[] = [];
  if (facts.funisOmitidos > 0) omitted.push(`${facts.funisOmitidos} funil(is)`);
  if (facts.etiquetasOmitidas > 0) omitted.push(`${facts.etiquetasOmitidas} etiqueta(s)`);
  if (omitted.length > 0) {
    rows.push(`- (the contact has ${omitted.join(' e ')} more — the list above isn't complete)`);
  }



  const fit: string[] = [];
  let total = 0;
  for (const row of rows) {
    if (total + row.length + 1 > MAX_FACT_CHARACTERS && fit.length > 0) {
      fit.push('- (more facts left out because of the size limit)');
      break;
    }
    fit.push(row);
    total += row.length + 1;
  }
  return fit.join('\n');
}
