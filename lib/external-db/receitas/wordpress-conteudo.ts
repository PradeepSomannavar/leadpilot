
import { z } from "zod";

import { precoNumero } from "./preco";
import { quotarIdentificadorMysql } from "./sql-mysql";
import {
  alvoDeLike,
  clausulaDeTermo,
  colunasDaTaxonomia,
  subqueryDeTermos,
  tabelasDaTaxonomia,
  type ContextoDeTaxonomia,
  type NivelDaTaxonomia,
} from "./taxonomia";
import { ErroDeFiltroDesconhecido } from "./erros";
import type { DefinicaoDeReceita } from "./tipos";

const DEFAULT_PREFIX = "wp_";
const PREFIX_REGEX = /^[A-Za-z0-9_]{1,20}$/;
const META_KEY_REGEX = /^[A-Za-z0-9_\-]{1,64}$/;

const TAXONOMY_REGEX = /^[a-z0-9_-]{1,32}$/;

const KEY_REGEX = /^[a-z][a-z0-9_]{0,31}$/;

const POST_TYPE_REGEX = /^[a-z0-9_\-]{1,20}$/;


export const TETO_ITENS_WORDPRESS_CONTEUDO = 5;


export const MAX_CAMPOS_WORDPRESS = 15;


export const MAX_CATEGORIAS_WORDPRESS = 6;


export const CHAVES_RESERVADAS = ["id", "titulo", "link"] as const;


export type TipoDeCampo = "texto" | "numero" | "preco";


export type FiltroDeCampo = "nenhum" | "contem" | "igual" | "minimo" | "maximo";


export type FiltroDeCategoria = "nenhum" | "contem" | "igual";


export interface CampoMapeado {
  chave: string;
  rotulo: string;
  meta_key: string;
  tipo: TipoDeCampo;
  filtro: FiltroDeCampo;
}


export interface CategoriaMapeada {
  chave: string;
  rotulo: string;
  taxonomia: string;
  nivel: NivelDaTaxonomia;
  filtro: FiltroDeCategoria;
}


export interface EsconderMapeado {
  meta_key: string;
  valores: string[];
}

const prefixSchema = z
  .string()
  .min(1)
  .max(20)
  .regex(PREFIX_REGEX, "Use only letters, numbers and underscores in the prefix.")
  .default(DEFAULT_PREFIX);

const postTypeSchema = z
  .string()
  .min(1, "Write the site's post type.")
  .max(20)
  .regex(
    POST_TYPE_REGEX,
    "Use only lowercase letters, numbers, underscores and hyphens in the post type.",
  );

const metaKeySchema = z
  .string()
  .min(1, "Write the field name on the site.")
  .max(64)
  .regex(
    META_KEY_REGEX,
    "Use only letters, numbers, underscores and hyphens in the field name.",
  );

const taxonomySchema = z
  .string()
  .min(1, "Write the category name on the site.")
  .max(32)
  .regex(
    TAXONOMY_REGEX,
    "Use only lowercase letters, numbers, underscores and hyphens in the category name.",
  );

const keySchema = z
  .string()
  .min(1)
  .max(32)
  .regex(
    KEY_REGEX,
    "Use only lowercase letters, numbers and underscores in the key, starting with a letter.",
  );

const labelSchema = z
  .string()
  .trim()
  .min(1, "Write a label for the data.")
  .max(40, "The label can have at most 40 characters.");

/** Um campo mapeado. */
const fieldSchema = z
  .object({
    chave: keySchema,
    rotulo: labelSchema,
    meta_key: metaKeySchema,
    tipo: z.enum(["texto", "numero", "preco"]),
    filtro: z.enum(["nenhum", "contem", "minimo", "maximo"]),
  })
  .strict()
  .superRefine((field, ctx) => {
    if (field.filtro === "contem" && field.tipo !== "texto") {
      ctx.addIssue({
        code: "custom",
        path: ["filtro"],
        message: "The content filter only applies to a text field.",
      });
    }
    if ((field.filtro === "minimo" || field.filtro === "maximo") && field.tipo === "texto") {
      ctx.addIssue({
        code: "custom",
        path: ["filtro"],
        message: "The minimum or maximum filter only applies to a numeric or price field.",
      });
    }
  });


const categorySchema = z
  .object({
    chave: keySchema,
    rotulo: labelSchema,
    taxonomia: taxonomySchema,
    nivel: z.enum(["qualquer", "filho", "raiz"]).default("qualquer"),
    filtro: z.enum(["nenhum", "contem", "igual"]),
  })
  .strict();

const hideSchema = z
  .object({
    meta_key: metaKeySchema,
    valores: z
      .array(z.string().min(1).max(60))
      .min(1, "Write at least one value to hide.")
      .max(10, "Write at most 10 values to hide."),
  })
  .strict();


export const PARAMETROS_FIXOS_WORDPRESS_CONTEUDO = z
  .object({
    prefixo: prefixSchema,
    post_type: postTypeSchema,
    campos: z
      .array(fieldSchema)
      .min(1, "Map at least one site field.")
      .max(MAX_CAMPOS_WORDPRESS, "Map at most 15 fields."),
    categorias: z
      .array(categorySchema)
      .max(MAX_CATEGORIAS_WORDPRESS, "Map at most 6 categories.")
      .default([]),
    esconder: hideSchema.optional(),
  })
  .strict()
  .superRefine((fixed, ctx) => {


    const seen = new Map<string, "campos" | "categorias">();
    fixed.campos.forEach((fieldLocal, i) => {
      if (seen.has(fieldLocal.chave)) {
        ctx.addIssue({
          code: "custom",
          path: ["campos", i, "chave"],
          message: "Each piece of data has only one key. Choose another key for one of them.",
        });
      }
      seen.set(fieldLocal.chave, "campos");
      if ((CHAVES_RESERVADAS as readonly string[]).includes(fieldLocal.chave)) {
        ctx.addIssue({
          code: "custom",
          path: ["campos", i, "chave"],
          message: "This key is reserved: the query output already uses that name.",
        });
      }
    });
    fixed.categorias.forEach((category, i) => {
      if (seen.has(category.chave)) {
        ctx.addIssue({
          code: "custom",
          path: ["categorias", i, "chave"],
          message: "Each piece of data has only one key. Choose another key for one of them.",
        });
      }
      seen.set(category.chave, "categorias");
      if ((CHAVES_RESERVADAS as readonly string[]).includes(category.chave)) {
        ctx.addIssue({
          code: "custom",
          path: ["categorias", i, "chave"],
          message: "This key is reserved: the query output already uses that name.",
        });
      }
    });
  });


export const PARAMETROS_DA_BUSCA_WORDPRESS_CONTEUDO = z
  .object({
    filtros: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
    limite: z
      .number()
      .int()
      .min(1)
      .max(TETO_ITENS_WORDPRESS_CONTEUDO)
      .optional()
      .default(TETO_ITENS_WORDPRESS_CONTEUDO),
  })
  .strict();

type WordpressSearch = z.output<typeof PARAMETROS_DA_BUSCA_WORDPRESS_CONTEUDO>;


interface RecipeConstants {
  prefixo?: string;
  post_type?: string;
  campos?: CampoMapeado[];
  categorias?: CategoriaMapeada[];
  esconder?: EsconderMapeado;
}


export function chaveDoRotulo(label: string): string {
  const base = label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
  if (base.length === 0) return "";


  return /^[a-z]/.test(base) ? base : `c_${base}`.slice(0, 32);
}


export function chaveUnica(base: string, used: readonly string[]): string {


  if (base.length === 0) return "";
  const occupied = (key: string): boolean =>
    used.includes(key) || (CHAVES_RESERVADAS as readonly string[]).includes(key);
  if (!occupied(base)) return base;
  let n = 2;
  while (occupied(`${base}_${n}`)) n += 1;
  return `${base}_${n}`.slice(0, 32);
}


function keyHolds(keyLocal: string): string | undefined {
  return KEY_REGEX.test(keyLocal) ? keyLocal : undefined;
}


const LABEL_OF_FILTER: Record<Exclude<FiltroDeCampo | FiltroDeCategoria, "nenhum">, string> = {
  contem: "contém",
  minimo: "mínimo",
  maximo: "máximo",
  igual: "igual",
};


export function descreverFiltrosDaInstancia(fixedLocal: unknown): string {
  const f = (fixedLocal ?? {}) as RecipeConstants;
  const parts: string[] = [];
  for (const fieldLocal2 of f.campos ?? []) {
    if (fieldLocal2.filtro === "nenhum") continue;
    parts.push(`${fieldLocal2.chave} (${fieldLocal2.rotulo}, ${LABEL_OF_FILTER[fieldLocal2.filtro]})`);
  }
  for (const categoryLocal of f.categorias ?? []) {
    if (categoryLocal.filtro === "nenhum") continue;
    parts.push(`${categoryLocal.chave} (${categoryLocal.rotulo}, ${LABEL_OF_FILTER[categoryLocal.filtro]})`);
  }
  if (parts.length === 0) return "available filters: no filter set up";
  return `available filters: ${parts.join("; ")}`;
}


export function validarFiltrosDaBusca(fixedLocal2: unknown, search: unknown): void {
  const f = (fixedLocal2 ?? {}) as RecipeConstants;
  const b = (search ?? {}) as { filtros?: Record<string, string | number> };
  const filters = b.filtros;
  if (!filters) return;

  const available = new Map<string, { rotulo: string; filtro: string }>();
  for (const fieldLocal3 of f.campos ?? []) available.set(fieldLocal3.chave, { rotulo: fieldLocal3.rotulo, filtro: fieldLocal3.filtro });
  for (const categoryLocal2 of f.categorias ?? []) {
    available.set(categoryLocal2.chave, { rotulo: categoryLocal2.rotulo, filtro: categoryLocal2.filtro });
  }

  for (const [keyLocal2, value] of Object.entries(filters)) {
    const data = available.get(keyLocal2);
    if (!data) {
      throw new ErroDeFiltroDesconhecido(
        keyLocal2,
        `The filter "${keyLocal2}" doesn't exist in this recipe. ${descreverFiltrosDaInstancia(fixedLocal2)}`,
      );
    }
    if (data.filtro === "nenhum") {
      throw new ErroDeFiltroDesconhecido(
        keyLocal2,
        `The field "${keyLocal2}" (${data.rotulo}) can't be filtered in this recipe. ${descreverFiltrosDaInstancia(fixedLocal2)}`,
      );
    }
    if ((data.filtro === "minimo" || data.filtro === "maximo") && typeof value !== "number") {
      throw new ErroDeFiltroDesconhecido(
        keyLocal2,
        `The filter "${keyLocal2}" (${data.rotulo}) expects a number, and received text.`,
      );
    }
    if ((data.filtro === "contem" || data.filtro === "igual") && typeof value !== "string") {
      throw new ErroDeFiltroDesconhecido(
        keyLocal2,
        `The filter "${keyLocal2}" (${data.rotulo}) expects text, and received a number.`,
      );
    }
  }
}


function comparisonNumeric(fieldLocal4: CampoMapeado, alias: string): string {
  if (fieldLocal4.tipo === "preco") return precoNumero(`${alias}.meta_value`);
  return `CAST(${alias}.meta_value AS DECIMAL(10,2))`;
}

export const RECEITA_WORDPRESS_CONTEUDO: DefinicaoDeReceita = {
  id: "wordpress-conteudo",
  familia: "wordpress",
  motores: ["mysql"],
  rotulo: "WordPress content (any post type)",
  resumo:
    "Any content from a WordPress site: properties, vehicles, courses, events, menu. The administrator states the post type and where each field comes from.",
  descricao:
    "Reads the published content of a WordPress site (ACF, or JetEngine in the standard post type mode): title, the fields the administrator maps and the link. The administrator states the post type and where each field comes from: a site field (meta_key) or a category (WordPress taxonomy). Each field mapped by the administrator can become a filter (contains, minimum, maximum or equal). A filter only applies when the corresponding field is mapped. Content with a hidden value (for example, sold) doesn't appear. No photo in this slice.",
  parametrosFixos: PARAMETROS_FIXOS_WORDPRESS_CONTEUDO,
  parametrosDaBusca: PARAMETROS_DA_BUSCA_WORDPRESS_CONTEUDO,
  descreverFiltros: descreverFiltrosDaInstancia,
  tabelas: (fixedLocal3) => {
    const f = (fixedLocal3 ?? {}) as RecipeConstants;
    const p = f.prefixo ?? DEFAULT_PREFIX;
    const base = [`${p}posts`, `${p}postmeta`];


    if ((f.categorias ?? []).length > 0) {
      base.push(...tabelasDaTaxonomia(p));
    }
    return base;
  },
  colunas: (fixedLocal4) => {
    const f = (fixedLocal4 ?? {}) as RecipeConstants;
    const p = f.prefixo ?? DEFAULT_PREFIX;
    const base: Record<string, string[]> = {
      [`${p}posts`]: ["ID", "post_title", "post_status", "post_type", "guid"],
      [`${p}postmeta`]: ["post_id", "meta_key", "meta_value"],
    };
    if ((f.categorias ?? []).length > 0) {
      Object.assign(base, colunasDaTaxonomia(p));
    }
    return base;
  },
  montar: (fixedLocal5, searchLocal, limit) => {
    const f = (fixedLocal5 ?? {}) as RecipeConstants;
    const p = f.prefixo ?? DEFAULT_PREFIX;
    const postType = f.post_type ?? "";
    const fields = (f.campos ?? []).filter((c) => keyHolds(c.chave) !== undefined);
    const categories = (f.categorias ?? []).filter((c) => keyHolds(c.chave) !== undefined);
    const hide = f.esconder;



    validarFiltrosDaBusca({ ...f, campos: fields, categorias: categories }, searchLocal);

    const posts = quotarIdentificadorMysql(`${p}posts`);
    const postmeta = quotarIdentificadorMysql(`${p}postmeta`);

    const values: unknown[] = [];
    const marker = (v: unknown): string => {
      values.push(v === undefined ? null : v);
      return `?`;
    };

    const ctx: ContextoDeTaxonomia = { prefixo: p, objeto: "p.ID", marcador: marker };


    const aliasOf = (fieldLocal5: CampoMapeado): string =>
      quotarIdentificadorMysql(`m${fieldLocal5.chave}`);



    const columns: string[] = ["p.ID as id", "p.post_title as titulo"];

    for (const fieldLocal6 of fields) {
      const alias = aliasOf(fieldLocal6);


      const expression = fieldLocal6.tipo === "preco" ? precoNumero(`${alias}.meta_value`) : `${alias}.meta_value`;


      columns.push(`${expression} as ${quotarIdentificadorMysql(fieldLocal6.chave)}`);
    }

    for (const categoryLocal3 of categories) {
      columns.push(
        `${subqueryDeTermos(ctx, categoryLocal3.taxonomia, categoryLocal3.nivel)} as ${quotarIdentificadorMysql(categoryLocal3.chave)}`,
      );
    }

    columns.push("p.guid as link");



    const joins: string[] = [];
    for (const fieldLocal7 of fields) {
      const alias = aliasOf(fieldLocal7);
      joins.push(
        `left join ${postmeta} ${alias} on ${alias}.post_id = p.ID and ${alias}.meta_key = ${marker(fieldLocal7.meta_key)}`,
      );
    }


    const clauses: string[] = [
      `p.post_type = ${marker(postType)}`,
      `p.post_status = ${marker("publish")}`,
    ];

    const b = (searchLocal ?? {}) as WordpressSearch;
    const filtersLocal = b.filtros ?? {};


    for (const fieldLocal8 of fields) {
      const valueLocal = filtersLocal[fieldLocal8.chave];
      if (valueLocal === undefined) continue;
      const alias = aliasOf(fieldLocal8);
      if (fieldLocal8.filtro === "contem") {
        clauses.push(`lower(${alias}.meta_value) like ${marker(alvoDeLike(String(valueLocal)))} escape '!'`);
      } else if (fieldLocal8.filtro === "minimo") {
        clauses.push(`(${comparisonNumeric(fieldLocal8, alias)}) >= ${marker(valueLocal)}`);
      } else if (fieldLocal8.filtro === "maximo") {
        clauses.push(`(${comparisonNumeric(fieldLocal8, alias)}) <= ${marker(valueLocal)}`);
      }
    }

    for (const categoryLocal4 of categories) {
      const valueLocal2 = filtersLocal[categoryLocal4.chave];
      if (valueLocal2 === undefined) continue;


      const mode = categoryLocal4.filtro === "igual" ? "igualdade" : "contem";
      clauses.push(
        clausulaDeTermo(ctx, categoryLocal4.taxonomia, categoryLocal4.nivel, String(valueLocal2), mode),
      );
    }


    const aliasHide = quotarIdentificadorMysql("mesconder");
    const fieldHidden = hide?.meta_key?.trim() ?? "";
    const valuesHidden = (hide?.valores ?? [])
      .map((v) => v.trim().toLowerCase())
      .filter((v) => v.length > 0)
      .slice(0, 10);
    if (fieldHidden.length > 0 && valuesHidden.length > 0) {

      const markField = marker(fieldHidden);
      const markers = valuesHidden.map((v) => marker(v)).join(", ");
      clauses.push(
        `not exists (select 1 from ${postmeta} ${aliasHide} where ${aliasHide}.post_id = p.ID ` +
          `and ${aliasHide}.meta_key = ${markField} and lower(${aliasHide}.meta_value) in (${markers}))`,
      );
    }

    // ─── 4. O SQL ────────────────────────────────────────────────────────────
    const sql =
      `select ${columns.join(", ")} ` +
      `from ${posts} p ` +
      `${joins.join(" ")} ` +
      `where ${clauses.join(" and ")} ` +
      `order by p.ID ` +
      `limit ${marker(limit ?? TETO_ITENS_WORDPRESS_CONTEUDO)}`;

    return { sql, valores: values };
  },
  tetoDeItens: TETO_ITENS_WORDPRESS_CONTEUDO,
};
