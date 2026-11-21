/** TAXONOMIA do WordPress — as três tabelas que guardam "categorias". */
import { escaparLikeMysql, quotarIdentificadorMysql } from "./sql-mysql";

/** O nível do termo dentro da hierarquia: - `qualquer`: */
export type NivelDaTaxonomia = "qualquer" | "filho" | "raiz";

/** As três tabelas de taxonomia, com o prefixo aplicado. */
export function tabelasDaTaxonomia(prefixo: string): string[] {
  return [`${prefixo}terms`, `${prefixo}term_taxonomy`, `${prefixo}term_relationships`];
}

/** As colunas que a receita usa de cada tabela de taxonomia. Só as USADAS: */
export function colunasDaTaxonomia(prefixo: string): Record<string, string[]> {
  return {
    [`${prefixo}terms`]: ["term_id", "name", "slug"],
    [`${prefixo}term_taxonomy`]: ["term_taxonomy_id", "term_id", "taxonomy", "parent"],
    [`${prefixo}term_relationships`]: ["object_id", "term_taxonomy_id"],
  };
}

/** O contexto que as duas montagens de SQL precisam: prefixo, o post e o placeholder. */
export interface ContextoDeTaxonomia {
  /** O prefixo das tabelas do WordPress (ex.: "wp_"). */
  prefixo: string;
  /** A coluna que identifica o post (ex.: "p.ID"). */
  objeto: string;
  /** Empurra o valor na lista de valores e devolve o placeholder "?". */
  marcador: (valor: unknown) => string;
}

/** O predicado de nível — some quando o nível é "qualquer". */
function clausulaDeNivel(nivel: NivelDaTaxonomia | undefined): string {
  if (nivel === "filho") return " and tt.parent <> 0";
  if (nivel === "raiz") return " and tt.parent = 0";
  return "";
}

/** O encadeamento `term_relationships → term_taxonomy → terms`, com os apelidos fixos. */
function encadeamento(ctx: ContextoDeTaxonomia): { tr: string; tt: string; t: string } {
  return {
    tr: quotarIdentificadorMysql(`${ctx.prefixo}term_relationships`),
    tt: quotarIdentificadorMysql(`${ctx.prefixo}term_taxonomy`),
    t: quotarIdentificadorMysql(`${ctx.prefixo}terms`),
  };
}

/**
 * A SUÍDA de uma categoria: uma subconsulta escalar que junta os nomes dos
 * termos do post numa única célula.
 */
export function subqueryDeTermos(
  ctx: ContextoDeTaxonomia,
  taxonomia: string,
  nivel: NivelDaTaxonomia | undefined,
): string {
  const { tr, tt, t } = encadeamento(ctx);
  return (
    `(select group_concat(t.name order by t.name separator ', ') ` +
    `from ${tr} tr join ${tt} tt on tt.term_taxonomy_id = tr.term_taxonomy_id ` +
    `join ${t} t on t.term_id = tt.term_id ` +
    `where tr.object_id = ${ctx.objeto} and tt.taxonomy = ${ctx.marcador(taxonomia)}${clausulaDeNivel(nivel)})`
  );
}

/** Como o filtro casa com o termo da categoria. */
export type ModoDeTermo = "contem" | "igualdade";

/** O FILTRO de uma categoria: `exists (...)` com o mesmo encadeamento. */
export function clausulaDeTermo(
  ctx: ContextoDeTaxonomia,
  taxonomia: string,
  nivel: NivelDaTaxonomia | undefined,
  valor: string,
  modo: ModoDeTermo,
): string {
  const { tr, tt, t } = encadeamento(ctx);
  // A ORDEM dos `marcador()` é a ORDEM dos `?` no texto: a taxonomia vem
  // primeiro, depois o nome e por último o slug.
  const marcaTaxonomia = ctx.marcador(taxonomia);
  if (modo === "igualdade") {
    const exato = valor.toLowerCase();
    const marcaNome = ctx.marcador(exato);
    const marcaSlug = ctx.marcador(exato);
    return (
      `exists (select 1 from ${tr} tr join ${tt} tt on tt.term_taxonomy_id = tr.term_taxonomy_id ` +
      `join ${t} t on t.term_id = tt.term_id ` +
      `where tr.object_id = ${ctx.objeto} and tt.taxonomy = ${marcaTaxonomia}${clausulaDeNivel(nivel)} ` +
      `and (lower(t.name) = ${marcaNome} or lower(t.slug) = ${marcaSlug}))`
    );
  }
  const marcaNome = ctx.marcador(alvoDeLike(valor));
  return (
    `exists (select 1 from ${tr} tr join ${tt} tt on tt.term_taxonomy_id = tr.term_taxonomy_id ` +
    `join ${t} t on t.term_id = tt.term_id ` +
    `where tr.object_id = ${ctx.objeto} and tt.taxonomy = ${marcaTaxonomia}${clausulaDeNivel(nivel)} ` +
    `and lower(t.name) like ${marcaNome} escape '!')`
  );
}

/** O alvo de um LIKE com os curingas do valor escapados (`!` é o escape do MySQL). */
export function alvoDeLike(valor: string): string {
  return `%${escaparLikeMysql(valor.toLowerCase())}%`;
}
