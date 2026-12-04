
import { scrubMessage } from '@/lib/sentry/scrub';


export const MAX_FUNIS_NO_CLASSIFICADOR = 3;

export const MAX_ETAPAS_POR_FUNIL = 2;

export const MAX_ETIQUETAS_NO_CLASSIFICADOR = 8;

export const MAX_CARACTERES_DE_NOME = 40;

export const MAX_CARACTERES_DOS_FATOS = 600;


export const CABECALHO_DOS_FATOS_NO_PROMPT =
  'This contact\'s CRM facts (OPEN deal and tags — context to decide the intent, NOT what to classify):';


export interface FunilComNegocioAberto {
  funil: string;
  etapas: string[];
}


export interface FatosDoCrm {
  funis: FunilComNegocioAberto[];
  etiquetas: string[];

  funisOmitidos: number;

  etiquetasOmitidas: number;
}


export interface LeituraDosFatosDoCrm {
  fatos: FatosDoCrm;
  motivo: 'contato_inexistente' | 'falha_na_leitura' | null;
}


export interface NegocioAbertoRow {
  funil: string | null;
  etapa: string | null;
}


export const FATOS_VAZIOS: FatosDoCrm = {
  funis: [],
  etiquetas: [],
  funisOmitidos: 0,
  etiquetasOmitidas: 0,
};


export function normalizarNome(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const clean = scrubMessage(raw.replace(/\s+/g, ' ').trim());
  if (clean === '') return '';
  return clean.length > MAX_CARACTERES_DE_NOME
    ? `${clean.slice(0, MAX_CARACTERES_DE_NOME - 1)}…`
    : clean;
}


function keyOfTag(tag: string): string {
  return tag.trim().toLowerCase();
}


export function montarFatosDoCrm(
  deals: readonly NegocioAbertoRow[],
  tagsRaw: readonly unknown[] | null | undefined,
): FatosDoCrm {
  const byPipeline = new Map<string, { funil: string; etapas: Set<string> }>();
  for (const row of deals) {
    const pipeline = normalizarNome(row?.funil);
    if (pipeline === '') continue;
    const current = byPipeline.get(pipeline) ?? { funil: pipeline, etapas: new Set<string>() };
    const stage = normalizarNome(row?.etapa);
    if (stage !== '') current.etapas.add(stage);
    byPipeline.set(pipeline, current);
  }

  const pipelines = [...byPipeline.values()]
    .map((f) => ({ funil: f.funil, etapas: [...f.etapas].sort((a, b) => a.localeCompare(b, 'pt-BR')) }))
    .sort((a, b) => a.funil.localeCompare(b.funil, 'pt-BR'));

  const tags: string[] = [];
  const seenItems = new Set<string>();
  for (const raw of tagsRaw ?? []) {
    const tag = normalizarNome(raw);
    if (tag === '') continue;
    const key = keyOfTag(tag);
    if (seenItems.has(key)) continue;
    seenItems.add(key);
    tags.push(tag);
  }
  tags.sort((a, b) => a.localeCompare(b, 'pt-BR'));

  return {
    funis: pipelines.slice(0, MAX_FUNIS_NO_CLASSIFICADOR).map((f) => ({
      funil: f.funil,
      etapas: f.etapas.slice(0, MAX_ETAPAS_POR_FUNIL),
    })),
    etiquetas: tags.slice(0, MAX_ETIQUETAS_NO_CLASSIFICADOR),
    funisOmitidos: Math.max(0, pipelines.length - MAX_FUNIS_NO_CLASSIFICADOR),
    etiquetasOmitidas: Math.max(0, tags.length - MAX_ETIQUETAS_NO_CLASSIFICADOR),
  };
}


export function temFatosDoCrm(facts: FatosDoCrm | null | undefined): facts is FatosDoCrm {
  if (!facts) return false;
  return facts.funis.length > 0 || facts.etiquetas.length > 0;
}


export function formatarFatosDoCrm(facts: FatosDoCrm | null | undefined): string {
  if (!temFatosDoCrm(facts)) return '';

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
    if (total + row.length + 1 > MAX_CARACTERES_DOS_FATOS && fit.length > 0) {
      fit.push('- (more facts left out because of the size limit)');
      break;
    }
    fit.push(row);
    total += row.length + 1;
  }
  return fit.join('\n');
}
