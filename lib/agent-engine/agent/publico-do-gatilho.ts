/** PÚBLICO DO AGENTE — "atenda SÓ este grupo" / "NÃO atenda aquele" (#3722). */
import type pg from 'pg';

/** O público declarado por uma versão do agente. Vazio = atende todo mundo. */
export interface PublicoDoAgente {
  /** Etiquetas (`contacts.tags`) que o contato PRECISA ter — uma basta. */
  incluirEtiquetas: readonly string[];
  /** Etiquetas que o contato NÃO pode ter. Vence qualquer inclusão. */
  excluirEtiquetas: readonly string[];
  /** Funis em que o contato precisa ter negócio aberto — um basta. */
  incluirFunis: readonly string[];
  /** Funis em que o contato NÃO pode ter negócio aberto. Vence a inclusão. */
  excluirFunis: readonly string[];
  /** Origens (`contacts.source`) de que o contato PRECISA ter vindo — uma basta. */
  incluirOrigens: readonly string[];
  /** Origens de que o contato NÃO pode ter vindo. Vence qualquer inclusão. */
  excluirOrigens: readonly string[];
}

/** Os fatos do contato que a régua lê. Só o que ela usa. */
export interface FatosDoContato {
  /** `contacts.tags`. */
  etiquetas: readonly string[];
  /** `crm_leads.pipeline_id` dos negócios ABERTOS do contato. */
  funisAbertos: readonly string[];
  /**
   * `contacts.source`. Opcional porque nasce depois dos fixtures que montam
   * este tipo à mão; ausente vale como "origem desconhecida":
   */
  origem?: string | null;
}

/** Teto de cada lista — o mesmo tamanho de `pipeline_ids`/`tool_ids` na tela. */
export const TETO_DO_PUBLICO = 50;

function listaDeTexto(bruto: unknown): string[] {
  if (!Array.isArray(bruto)) return [];
  const saida: string[] = [];
  const vistas = new Set<string>();
  for (const item of bruto) {
    if (typeof item !== 'string') continue;
    const limpo = item.trim();
    if (limpo === '') continue;
    // Comparação sem caixa é do CONTRATO ("etiqueta é a do contato, sem
    // diferença de maiúscula");
    const chave = limpo.toLowerCase();
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    saida.push(limpo);
    if (saida.length >= TETO_DO_PUBLICO) break;
  }
  return saida;
}

/** Lê o público de `trigger_config` (jsonb cru da versão publicada). */
export function lerPublicoDoGatilho(triggerConfig: unknown): PublicoDoAgente | null {
  if (triggerConfig === null || typeof triggerConfig !== 'object') return null;
  const filters = (triggerConfig as { filters?: unknown }).filters;
  if (filters === null || typeof filters !== 'object') return null;
  const f = filters as Record<string, unknown>;
  const publico: PublicoDoAgente = {
    incluirEtiquetas: listaDeTexto(f.include_tags),
    excluirEtiquetas: listaDeTexto(f.exclude_tags),
    incluirFunis: listaDeTexto(f.include_pipeline_ids),
    excluirFunis: listaDeTexto(f.exclude_pipeline_ids),
    incluirOrigens: listaDeTexto(f.include_sources),
    excluirOrigens: listaDeTexto(f.exclude_sources),
  };
  const vazio =
    publico.incluirEtiquetas.length === 0 &&
    publico.excluirEtiquetas.length === 0 &&
    publico.incluirFunis.length === 0 &&
    publico.excluirFunis.length === 0 &&
    publico.incluirOrigens.length === 0 &&
    publico.excluirOrigens.length === 0;
  return vazio ? null : publico;
}

function chave(tag: string): string {
  return tag.trim().toLowerCase();
}

/** Qual regra do público decidiu — o motivo que vai para o rastro do turno. */
export type RegraDoPublico =
  | 'passou'
  | 'barrado_por_etiqueta_excluida'
  | 'barrado_por_funil_excluido'
  | 'barrado_por_origem_excluida'
  | 'barrado_por_etiqueta_exigida'
  | 'barrado_por_funil_exigido'
  | 'barrado_por_origem_exigida';

/** A decisão de UM público sobre UM contato, com o motivo. */
export interface DecisaoDoPublico {
  passa: boolean;
  regra: RegraDoPublico;
  /**
   * O item DECLARADO no público que decidiu (etiqueta como o admin digitou, ou
   * `pipeline_id`).
   */
  valor: string | null;
}

/** Este contato passa neste público, E POR QUÊ. */
export function avaliarPublico(publico: PublicoDoAgente, fatos: FatosDoContato): DecisaoDoPublico {
  const temEtiqueta = new Set(fatos.etiquetas.map(chave));
  const abertos = new Set(fatos.funisAbertos);
  const origem = typeof fatos.origem === 'string' && fatos.origem.trim() !== '' ? chave(fatos.origem) : null;

  // 1. A EXCLUSÃO VENCE — nem a inclusão reabre.
  for (const tag of publico.excluirEtiquetas) {
    if (temEtiqueta.has(chave(tag))) {
      return { passa: false, regra: 'barrado_por_etiqueta_excluida', valor: tag };
    }
  }
  for (const funil of publico.excluirFunis) {
    if (abertos.has(funil)) {
      return { passa: false, regra: 'barrado_por_funil_excluido', valor: funil };
    }
  }
  for (const fonte of publico.excluirOrigens) {
    if (origem !== null && origem === chave(fonte)) {
      return { passa: false, regra: 'barrado_por_origem_excluida', valor: fonte };
    }
  }

  // 2. Depois, TODAS as inclusões configuradas (E entre as listas, OU dentro).
  if (publico.incluirEtiquetas.length > 0) {
    const alguma = publico.incluirEtiquetas.some((tag) => temEtiqueta.has(chave(tag)));
    if (!alguma) return { passa: false, regra: 'barrado_por_etiqueta_exigida', valor: null };
  }
  if (publico.incluirFunis.length > 0) {
    const algum = publico.incluirFunis.some((funil) => abertos.has(funil));
    if (!algum) return { passa: false, regra: 'barrado_por_funil_exigido', valor: null };
  }
  if (publico.incluirOrigens.length > 0) {
    const alguma = origem !== null && publico.incluirOrigens.some((fonte) => chave(fonte) === origem);
    if (!alguma) return { passa: false, regra: 'barrado_por_origem_exigida', valor: null };
  }
  return { passa: true, regra: 'passou', valor: null };
}

/** Este contato passa neste público? */
export function passaNoPublico(publico: PublicoDoAgente, fatos: FatosDoContato): boolean {
  return avaliarPublico(publico, fatos).passa;
}

/** Os fatos do contato: etiquetas e origem da ficha + funis dos negócios ABERTOS. */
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
