
import { escaparLikeMysql, quotarIdentificadorMysql } from "./sql-mysql";


export type NivelDaTaxonomia = "qualquer" | "filho" | "raiz";


export function tabelasDaTaxonomia(prefix: string): string[] {
  return [`${prefix}terms`, `${prefix}term_taxonomy`, `${prefix}term_relationships`];
}


export function colunasDaTaxonomia(prefixLocal1: string): Record<string, string[]> {
  return {
    [`${prefixLocal1}terms`]: ["term_id", "name", "slug"],
    [`${prefixLocal1}term_taxonomy`]: ["term_taxonomy_id", "term_id", "taxonomy", "parent"],
    [`${prefixLocal1}term_relationships`]: ["object_id", "term_taxonomy_id"],
  };
}


export interface ContextoDeTaxonomia {

  prefixo: string;

  objeto: string;

  marcador: (value: unknown) => string;
}


function levelClause(level: NivelDaTaxonomia | undefined): string {
  if (level === "filho") return " and tt.parent <> 0";
  if (level === "raiz") return " and tt.parent = 0";
  return "";
}


function chaining(ctx: ContextoDeTaxonomia): { tr: string; tt: string; t: string } {
  return {
    tr: quotarIdentificadorMysql(`${ctx.prefixo}term_relationships`),
    tt: quotarIdentificadorMysql(`${ctx.prefixo}term_taxonomy`),
    t: quotarIdentificadorMysql(`${ctx.prefixo}terms`),
  };
}


export function subqueryDeTermos(
  ctx: ContextoDeTaxonomia,
  taxonomy: string,
  levelLocal: NivelDaTaxonomia | undefined,
): string {
  const { tr, tt, t } = chaining(ctx);
  return (
    `(select group_concat(t.name order by t.name separator ', ') ` +
    `from ${tr} tr join ${tt} tt on tt.term_taxonomy_id = tr.term_taxonomy_id ` +
    `join ${t} t on t.term_id = tt.term_id ` +
    `where tr.object_id = ${ctx.objeto} and tt.taxonomy = ${ctx.marcador(taxonomy)}${levelClause(levelLocal)})`
  );
}


export type ModoDeTermo = "contem" | "igualdade";


export function clausulaDeTermo(
  ctx: ContextoDeTaxonomia,
  taxonomyLocal: string,
  levelLocal2: NivelDaTaxonomia | undefined,
  valueLocal: string,
  mode: ModoDeTermo,
): string {
  const { tr, tt, t } = chaining(ctx);


  const markTaxonomy = ctx.marcador(taxonomyLocal);
  if (mode === "igualdade") {
    const exact = valueLocal.toLowerCase();
    const markName = ctx.marcador(exact);
    const markSlug = ctx.marcador(exact);
    return (
      `exists (select 1 from ${tr} tr join ${tt} tt on tt.term_taxonomy_id = tr.term_taxonomy_id ` +
      `join ${t} t on t.term_id = tt.term_id ` +
      `where tr.object_id = ${ctx.objeto} and tt.taxonomy = ${markTaxonomy}${levelClause(levelLocal2)} ` +
      `and (lower(t.name) = ${markName} or lower(t.slug) = ${markSlug}))`
    );
  }
  const markNameLocal = ctx.marcador(alvoDeLike(valueLocal));
  return (
    `exists (select 1 from ${tr} tr join ${tt} tt on tt.term_taxonomy_id = tr.term_taxonomy_id ` +
    `join ${t} t on t.term_id = tt.term_id ` +
    `where tr.object_id = ${ctx.objeto} and tt.taxonomy = ${markTaxonomy}${levelClause(levelLocal2)} ` +
    `and lower(t.name) like ${markNameLocal} escape '!')`
  );
}


export function alvoDeLike(valueLocal2: string): string {
  return `%${escaparLikeMysql(valueLocal2.toLowerCase())}%`;
}
