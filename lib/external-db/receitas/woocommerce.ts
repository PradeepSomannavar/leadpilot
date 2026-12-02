
import { z } from "zod";

import type { DefinicaoDeReceita } from "./tipos";
import { quotarIdentificadorMysql, escaparLikeMysql } from "./sql-mysql";

const DEFAULT_PREFIX = "wp_";
const PREFIX_REGEX = /^[A-Za-z0-9_]{1,20}$/;


export const TETO_ITENS_WOOCOMMERCE = 5;


export const MAX_TERMOS_WOOCOMMERCE = 4;

const prefixSchema = z
  .string()
  .min(1)
  .max(20)
  .regex(PREFIX_REGEX, "Use only letters, numbers and underscore in the prefix.")
  .default(DEFAULT_PREFIX);


export const PARAMETROS_FIXOS_WOOCOMMERCE = z
  .object({
    prefixo: prefixSchema,
  })
  .strict();


const wordSchema = z.string().trim().min(2).max(60);


export const PARAMETROS_DA_BUSCA_WOOCOMMERCE = z
  .object({

    termos: z.array(wordSchema).min(1).max(MAX_TERMOS_WOOCOMMERCE).optional(),

    preco_max: z.number().nonnegative().optional(),

    so_em_estoque: z.boolean().optional(),
    /** 1 .. tetoDeItens. */
    limite: z.number().int().min(1).max(TETO_ITENS_WOOCOMMERCE).optional().default(TETO_ITENS_WOOCOMMERCE),

    ordem: z.enum(["antigos", "recentes"]).optional().default("antigos"),
  })
  .strict();


const PRICE_COLUMN =
  "COALESCE(NULLIF(CAST(mp.meta_value AS DECIMAL(10,2)), 0), CAST(mrp.meta_value AS DECIMAL(10,2)))";

type WoocommerceSearch = z.output<typeof PARAMETROS_DA_BUSCA_WOOCOMMERCE>;

export const RECEITA_WOOCOMMERCE_PRODUTOS: DefinicaoDeReceita = {
  id: "woocommerce-produtos",
  familia: "woocommerce",
  motores: ["mysql"],
  rotulo: "WooCommerce store products",
  resumo: "The store's published products: title, price, SKU and stock.",
  descricao:
    "Reads the published WordPress/WooCommerce products: title, price, SKU and stock. The prefix is what appears before _posts in the WordPress database (default wp_). To bring the newest first (for example, 'the latest products'), use ordem: \"recentes\"; without an order, the oldest come first. Does the customer ask for several items? Split each one into a term, singular or plural, without \"and\" or a comma inside the term (e.g.: \"t-shirts and ice creams\" becomes termos: [\"t-shirt\", \"ice cream\"]). Each term matches its words (in any accepted form) in title, SKU or excerpt (post_excerpt). The cap is the limit times the number of terms (up to 20). No photo and no pipeline in this slice (R4/R5 come later). If a term brings nothing, try a synonym in a new call.",
  parametrosFixos: PARAMETROS_FIXOS_WOOCOMMERCE,
  parametrosDaBusca: PARAMETROS_DA_BUSCA_WOOCOMMERCE,
  tabelas: (fixed) => {
    const p = ((fixed ?? {}) as { prefixo?: string }).prefixo ?? DEFAULT_PREFIX;
    return [`${p}posts`, `${p}postmeta`];
  },
  colunas: (fixedLocal) => {
    const p = ((fixedLocal ?? {}) as { prefixo?: string }).prefixo ?? DEFAULT_PREFIX;
    return {
      [`${p}posts`]: ["ID", "post_title", "post_status", "post_type", "guid", "post_excerpt"],
      [`${p}postmeta`]: ["post_id", "meta_key", "meta_value"],
    };
  },
  montar: (fixedLocal2, search, limit) => {
    const p = ((fixedLocal2 ?? {}) as { prefixo?: string }).prefixo ?? DEFAULT_PREFIX;
    const posts = quotarIdentificadorMysql(`${p}posts`);
    const postmeta = quotarIdentificadorMysql(`${p}postmeta`);
    const mp = quotarIdentificadorMysql("mp");
    const mrp = quotarIdentificadorMysql("mrp");
    const msku = quotarIdentificadorMysql("msku");
    const mstock = quotarIdentificadorMysql("mstock");

    const values: unknown[] = [];
    const marker = (v: unknown): string => {
      values.push(v === undefined ? null : v);
      return `?`;
    };

    const b = search as WoocommerceSearch;

    const direction = b.ordem === "recentes" ? " desc" : "";
    const effectiveLimit = Math.max(1, Math.floor(limit ?? TETO_ITENS_WOOCOMMERCE));


    function variantsFromWord(word: string): string[] {
      const base = word.toLowerCase();
      const variants = new Set<string>([base]);
      if (base.length > 3 && base.endsWith("s")) {
        variants.add(base.slice(0, -1));
      }
      return [...variants];
    }


    function termClause(term: string): { sql: string; valores: unknown[] } {
      const words = term.split(/\s+/).filter((w) => w.length > 0);
      const valueLocal: unknown[] = [];
      const mark = (v: unknown): string => {
        valueLocal.push(v === undefined ? null : v);
        return `?`;
      };

      const blocksByWord = words.map((wordLocal) => {
        const variantsLocal = variantsFromWord(wordLocal);
        const ors = variantsLocal.flatMap((variant) => [
          `replace(lower(cast(${posts}.post_title as char)), ' ', '') like ${mark(`%${escaparLikeMysql(variant)}%`)} escape '!'`,
          `replace(lower(cast(${msku}.meta_value as char)), ' ', '') like ${mark(`%${escaparLikeMysql(variant)}%`)} escape '!'`,
          `replace(lower(cast(${posts}.post_excerpt as char)), ' ', '') like ${mark(`%${escaparLikeMysql(variant)}%`)} escape '!'`,
        ]);
        return `(${ors.join(" or ")})`;
      });

      return { sql: blocksByWord.join(" and "), valores: valueLocal };
    }


    function buildJoins(): string[] {
      return [


        `left join ${postmeta} ${mp} on ${mp}.post_id = ${posts}.ID and ${mp}.meta_key = ${marker("_price")}`,
        `left join ${postmeta} ${mrp} on ${mrp}.post_id = ${posts}.ID and ${mrp}.meta_key = ${marker("_regular_price")}`,
        `left join ${postmeta} ${msku} on ${msku}.post_id = ${posts}.ID and ${msku}.meta_key = ${marker("_sku")}`,
        `left join ${postmeta} ${mstock} on ${mstock}.post_id = ${posts}.ID and ${mstock}.meta_key = ${marker("_stock_status")}`,
      ];
    }


    function buildBase(): string[] {
      const base: string[] = [
        `${posts}.post_type = ${marker("product")}`,
        `${posts}.post_status = ${marker("publish")}`,
      ];
      const priceMax = b.preco_max;
      if (priceMax !== undefined) {

        base.push(`(${PRICE_COLUMN}) <= ${marker(priceMax)}`);
      }
      const onlyInStock = b.so_em_estoque;
      if (onlyInStock) {
        base.push(`${mstock}.meta_value = ${marker("instock")}`);
      }
      return base;
    }

    const terms = b.termos;

    if (terms && terms.length > 0) {

      const blocks: string[] = [];
      for (const termLocal of terms) {
        const termPos = marker(termLocal); // 1
        const joins = buildJoins(); // 2-5
        const base = buildBase(); // 6-N
        const clause = termClause(termLocal);
        clause.valores.forEach((v) => values.push(v));
        const limitInternal = marker(effectiveLimit);
        blocks.push(
          `(
            select ${posts}.ID as id, ${posts}.post_title as titulo, ${PRICE_COLUMN} as preco, ${msku}.meta_value as sku, ${mstock}.meta_value as estoque, ${posts}.guid as link, ${termPos} as termo
            from ${posts}
            ${joins.join(" ")}
            where ${base.join(" and ")} and ${clause.sql}
            order by ${posts}.ID${direction}
            limit ${limitInternal}
          )`,
        );
      }

      const limitTotal = marker(effectiveLimit * terms.length);
      const sql =
        `select * from (${blocks.join(" union all ")}) as t order by t.id${direction} limit ${limitTotal}`;

      return { sql, valores: values };
    }


    const joins = buildJoins();
    const base = buildBase();
    const sql =
      `select ${posts}.ID as id, ` +
      `${posts}.post_title as titulo, ` +
      `${PRICE_COLUMN} as preco, ` +
      `${msku}.meta_value as sku, ` +
      `${mstock}.meta_value as estoque, ` +
      `${posts}.guid as link ` +
      `from ${posts} ` +
      `${joins.join(" ")} ` +
      `where ${base.join(" and ")} ` +
      `order by ${posts}.ID${direction} ` +
      `limit ${marker(effectiveLimit)}`;

    return { sql, valores: values };
  },
  tetoDeItens: TETO_ITENS_WOOCOMMERCE,
};
