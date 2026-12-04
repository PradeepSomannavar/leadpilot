
import type pg from 'pg';


export interface PublicoDoAgente {

  incluirEtiquetas: readonly string[];

  excluirEtiquetas: readonly string[];

  incluirFunis: readonly string[];

  excluirFunis: readonly string[];

  incluirOrigens: readonly string[];

  excluirOrigens: readonly string[];
}


export interface FatosDoContato {
  /** `contacts.tags`. */
  etiquetas: readonly string[];

  funisAbertos: readonly string[];

  origem?: string | null;
}


export const TETO_DO_PUBLICO = 50;

function listOfText(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const output: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim();
    if (clean === '') continue;


    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(clean);
    if (output.length >= TETO_DO_PUBLICO) break;
  }
  return output;
}


export function lerPublicoDoGatilho(triggerConfig: unknown): PublicoDoAgente | null {
  if (triggerConfig === null || typeof triggerConfig !== 'object') return null;
  const filters = (triggerConfig as { filters?: unknown }).filters;
  if (filters === null || typeof filters !== 'object') return null;
  const f = filters as Record<string, unknown>;
  const audience: PublicoDoAgente = {
    incluirEtiquetas: listOfText(f.include_tags),
    excluirEtiquetas: listOfText(f.exclude_tags),
    incluirFunis: listOfText(f.include_pipeline_ids),
    excluirFunis: listOfText(f.exclude_pipeline_ids),
    incluirOrigens: listOfText(f.include_sources),
    excluirOrigens: listOfText(f.exclude_sources),
  };
  const empty =
    audience.incluirEtiquetas.length === 0 &&
    audience.excluirEtiquetas.length === 0 &&
    audience.incluirFunis.length === 0 &&
    audience.excluirFunis.length === 0 &&
    audience.incluirOrigens.length === 0 &&
    audience.excluirOrigens.length === 0;
  return empty ? null : audience;
}

function keyLocal(tag: string): string {
  return tag.trim().toLowerCase();
}


export type RegraDoPublico =
  | 'passou'
  | 'barrado_por_etiqueta_excluida'
  | 'barrado_por_funil_excluido'
  | 'barrado_por_origem_excluida'
  | 'barrado_por_etiqueta_exigida'
  | 'barrado_por_funil_exigido'
  | 'barrado_por_origem_exigida';


export interface DecisaoDoPublico {
  passa: boolean;
  regra: RegraDoPublico;

  valor: string | null;
}


export function avaliarPublico(audienceLocal: PublicoDoAgente, facts: FatosDoContato): DecisaoDoPublico {
  const hasTag = new Set(facts.etiquetas.map(keyLocal));
  const open = new Set(facts.funisAbertos);
  const origin = typeof facts.origem === 'string' && facts.origem.trim() !== '' ? keyLocal(facts.origem) : null;


  for (const tag of audienceLocal.excluirEtiquetas) {
    if (hasTag.has(keyLocal(tag))) {
      return { passa: false, regra: 'barrado_por_etiqueta_excluida', valor: tag };
    }
  }
  for (const pipeline of audienceLocal.excluirFunis) {
    if (open.has(pipeline)) {
      return { passa: false, regra: 'barrado_por_funil_excluido', valor: pipeline };
    }
  }
  for (const sourceLocal of audienceLocal.excluirOrigens) {
    if (origin !== null && origin === keyLocal(sourceLocal)) {
      return { passa: false, regra: 'barrado_por_origem_excluida', valor: sourceLocal };
    }
  }


  if (audienceLocal.incluirEtiquetas.length > 0) {
    const someLocal = audienceLocal.incluirEtiquetas.some((tag) => hasTag.has(keyLocal(tag)));
    if (!someLocal) return { passa: false, regra: 'barrado_por_etiqueta_exigida', valor: null };
  }
  if (audienceLocal.incluirFunis.length > 0) {
    const someLocal2 = audienceLocal.incluirFunis.some((pipelineLocal) => open.has(pipelineLocal));
    if (!someLocal2) return { passa: false, regra: 'barrado_por_funil_exigido', valor: null };
  }
  if (audienceLocal.incluirOrigens.length > 0) {
    const someLocal3 = origin !== null && audienceLocal.incluirOrigens.some((sourceLocal2) => keyLocal(sourceLocal2) === origin);
    if (!someLocal3) return { passa: false, regra: 'barrado_por_origem_exigida', valor: null };
  }
  return { passa: true, regra: 'passou', valor: null };
}


export function passaNoPublico(audienceLocal2: PublicoDoAgente, factsLocal: FatosDoContato): boolean {
  return avaliarPublico(audienceLocal2, factsLocal).passa;
}


export async function carregarFatosDoContato(
  db: Pick<pg.Pool, 'query'>,
  organizationId: string,
  contactId: string,
): Promise<FatosDoContato> {
  const { rows } = await db.query<{ tags: string[] | null; source: string | null; funis: string[] | null }>(
    `select c.tags,
            c.source,
            (select array_agg(distinct l.pipeline_id::text)
               from crm_leads l
              where l.organization_id = $1
                and l.contact_id = $2
                and l.status = 'open') as funis
       from contacts c
      where c.organization_id = $1 and c.id = $2`,
    [organizationId, contactId],
  );
  const r = rows[0];
  if (r === undefined) return { etiquetas: [], funisAbertos: [], origem: null };
  return {
    etiquetas: (r.tags ?? []).filter((t): t is string => typeof t === 'string'),
    funisAbertos: (r.funis ?? []).filter((f): f is string => typeof f === 'string'),
    origem: typeof r.source === 'string' ? r.source : null,
  };
}
