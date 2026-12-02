
import { z } from "zod";

import { precoNumero } from "./preco";
import { quotarIdentificadorMysql } from "./sql-mysql";
import { alvoDeLike } from "./taxonomia";
import { ErroDeFiltroDesconhecido } from "./erros";
import type { DefinicaoDeReceita } from "./tipos";

const TABLE_REGEX = /^[A-Za-z0-9_]{1,64}$/;
const COLUMN_REGEX = /^[A-Za-z0-9_]{1,64}$/;


export const TETO_ITENS_TABELA_DIRETA = 5;


export const MAX_CAMPOS_TABELA_DIRETA = 15;


export const CHAVES_RESERVADAS_TABELA_DIRETA = ["id", "titulo", "link"] as const;


export interface CampoMapeadoTabelaDireta {
  chave: string;
  rotulo: string;
  coluna: string;
  tipo: TipoDeCampoTabelaDireta;
  filtro: FiltroDeCampoTabelaDireta;
}


export interface EsconderQuandoTabelaDireta {
  coluna: string;
  valores: string[];
}


export interface SoMostrarQuandoTabelaDireta {
  coluna: string;
  valor: string;
}


const columnSchema = z
  .string()
  .min(1, "Write the column name in the table.")
  .max(64)
  .regex(
    COLUMN_REGEX,
    "Use only letters, numbers and underscore in the column name.",
  );

const tableSchema = z
  .string()
  .min(1, "Write the table name in the database.")
  .max(64)
  .regex(
    TABLE_REGEX,
    "Use only letters, numbers and underscore in the table name.",
  );

const fieldSchema = z
  .object({
    chave: z
      .string()
      .min(1)
      .max(32)
      .regex(
        /^[a-z][a-z0-9_]{0,31}$/,
        "Use only lowercase letters, numbers and underscores in the key, starting with a letter.",
      ),
    rotulo: z
      .string()
      .trim()
      .min(1, "Write a label for the data.")
      .max(40, "The label can have at most 40 characters."),
    coluna: columnSchema,
    tipo: z.enum(["texto", "numero", "preco"]),
    filtro: z.enum(["nenhum", "contem", "igual", "minimo", "maximo"]),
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

const onlyShowWhenSchema = z
  .object({
    coluna: columnSchema,
    valor: z.string().min(1, "Write the value that should appear."),
  })
  .strict();

const hideWhenSchema = z
  .object({
    coluna: columnSchema,
    valores: z
      .array(z.string().min(1).max(60))
      .min(1, "Write at least one value to hide.")
      .max(10, "Write at most 10 values to hide."),
  })
  .strict();


export const PARAMETROS_FIXOS_TABELA_DIRETA = z
  .object({
    tabela: tableSchema,
    coluna_id: columnSchema,
    coluna_titulo: columnSchema,
    campos: z
      .array(fieldSchema)
      .min(1, "Map at least one piece of data from the table.")
      .max(MAX_CAMPOS_TABELA_DIRETA, "Map at most 15 data fields."),
    so_mostrar_quando: onlyShowWhenSchema.optional(),
    esconder_quando: hideWhenSchema.optional(),
  })
  .strict()
  .superRefine((fixed, ctx) => {


    const seen = new Set<string>();
    fixed.campos.forEach((fieldLocal, i) => {
      if (seen.has(fieldLocal.chave)) {
        ctx.addIssue({
          code: "custom",
          path: ["campos", i, "chave"],
          message: "Each piece of data has only one key. Choose another key for one of them.",
        });
      }
      seen.add(fieldLocal.chave);
      if ((CHAVES_RESERVADAS_TABELA_DIRETA as readonly string[]).includes(fieldLocal.chave)) {
        ctx.addIssue({
          code: "custom",
          path: ["campos", i, "chave"],
          message: "This key is reserved: the query output already uses that name.",
        });
      }
    });
  });


export const PARAMETROS_DA_BUSCA_TABELA_DIRETA = z
  .object({
    filtros: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
    limite: z
      .number()
      .int()
      .min(1)
      .max(TETO_ITENS_TABELA_DIRETA)
      .optional()
      .default(TETO_ITENS_TABELA_DIRETA),
  })
  .strict();

type DirectTableSearch = z.output<typeof PARAMETROS_DA_BUSCA_TABELA_DIRETA>;


interface RecipeConstants {
  tabela?: string;
  coluna_id?: string;
  coluna_titulo?: string;
  campos?: CampoMapeadoTabelaDireta[];
  so_mostrar_quando?: SoMostrarQuandoTabelaDireta;
  esconder_quando?: EsconderQuandoTabelaDireta;
}


export function descreverFiltrosDaInstanciaTabelaDireta(fixedLocal: unknown): string {
  const f = (fixedLocal ?? {}) as RecipeConstants;
  const parts: string[] = [];
  for (const fieldLocal2 of f.campos ?? []) {
    if (fieldLocal2.filtro === "nenhum") continue;
    parts.push(`${fieldLocal2.chave} (${fieldLocal2.rotulo}, ${fieldLocal2.filtro})`);
  }
  if (parts.length === 0) return "available filters: no filter set up";
  return `available filters: ${parts.join("; ")}`;
}


export function validarFiltrosDaBuscaTabelaDireta(fixedLocal2: unknown, search: unknown): void {
  const f = (fixedLocal2 ?? {}) as RecipeConstants;
  const b = (search ?? {}) as { filtros?: Record<string, string | number> };
  const filters = b.filtros;
  if (!filters) return;

  const available = new Map<string, { rotulo: string; filtro: string }>();
  for (const fieldLocal3 of f.campos ?? []) available.set(fieldLocal3.chave, { rotulo: fieldLocal3.rotulo, filtro: fieldLocal3.filtro });

  for (const [key, value] of Object.entries(filters)) {
    const data = available.get(key);
    if (!data) {
      throw new ErroDeFiltroDesconhecido(
        key,
        `The filter "${key}" doesn't exist in this recipe. ${descreverFiltrosDaInstanciaTabelaDireta(fixedLocal2)}`,
      );
    }
    if (data.filtro === "nenhum") {
      throw new ErroDeFiltroDesconhecido(
        key,
        `The field "${key}" (${data.rotulo}) can't be filtered in this recipe. ${descreverFiltrosDaInstanciaTabelaDireta(fixedLocal2)}`,
      );
    }
    if ((data.filtro === "minimo" || data.filtro === "maximo") && typeof value !== "number") {
      throw new ErroDeFiltroDesconhecido(
        key,
        `The filter "${key}" (${data.rotulo}) expects a number, and received text.`,
      );
    }
    if ((data.filtro === "contem" || data.filtro === "igual") && typeof value !== "string") {
      throw new ErroDeFiltroDesconhecido(
        key,
        `The filter "${key}" (${data.rotulo}) expects text, and received a number.`,
      );
    }
  }
}


export type TipoDeCampoTabelaDireta = "texto" | "numero" | "preco";


export type FiltroDeCampoTabelaDireta = "nenhum" | "contem" | "igual" | "minimo" | "maximo";


function comparisonNumeric(fieldLocal4: CampoMapeadoTabelaDireta, alias: string): string {
  if (fieldLocal4.tipo === "preco") {
    return precoNumero(`${alias}.${quotarIdentificadorMysql(fieldLocal4.coluna)}`);
  }
  return `CAST(${alias}.${quotarIdentificadorMysql(fieldLocal4.coluna)} AS DECIMAL(10,2))`;
}

export const RECEITA_TABELA_DIRETA: DefinicaoDeReceita = {
  id: "tabela-direta",
  familia: "tabela-direta",
  motores: ["mysql"],
  rotulo: "Direct table (any flat table)",
  resumo:
    "Any flat table in the external database: one row per item, one column per field. The administrator states the table, the id column and the title column, and maps each field.",
  descricao:
    "Reads a flat table from the source database: the id, the title and the fields the administrator maps. The administrator states the table, the id column and the title column, and maps each column as a field (text, number or price). Each field mapped by the administrator can become a filter (contains, minimum, maximum or equal). It can be restricted to 'only show when <column> = <value>' and 'hide when <column> in <values>'. A filter only applies when the corresponding field is mapped. No JOIN, no taxonomy, no photo in this slice.",
  parametrosFixos: PARAMETROS_FIXOS_TABELA_DIRETA,
  parametrosDaBusca: PARAMETROS_DA_BUSCA_TABELA_DIRETA,
  descreverFiltros: descreverFiltrosDaInstanciaTabelaDireta,
  tabelas: (fixedLocal3) => {
    const f = (fixedLocal3 ?? {}) as RecipeConstants;
    return [f.tabela ?? ""];
  },
  colunas: (fixedLocal4) => {
    const f = (fixedLocal4 ?? {}) as RecipeConstants;
    const columns: string[] = [f.coluna_id ?? "", f.coluna_titulo ?? ""];
    for (const fieldLocal5 of f.campos ?? []) columns.push(fieldLocal5.coluna);
    if (f.so_mostrar_quando?.coluna) columns.push(f.so_mostrar_quando.coluna);
    if (f.esconder_quando?.coluna) columns.push(f.esconder_quando.coluna);
    return { [f.tabela ?? ""]: columns };
  },
  montar: (fixedLocal5, searchLocal, limit) => {
    const f = (fixedLocal5 ?? {}) as RecipeConstants;
    const table = quotarIdentificadorMysql(f.tabela ?? "");
    const columnId = quotarIdentificadorMysql(f.coluna_id ?? "");
    const columnTitle = quotarIdentificadorMysql(f.coluna_titulo ?? "");
    const fields = (f.campos ?? []).filter((c) => /^[a-z][a-z0-9_]{0,31}$/.test(c.chave));
    const onlyShow = f.so_mostrar_quando;
    const hide = f.esconder_quando;


    validarFiltrosDaBuscaTabelaDireta({ ...f }, searchLocal);

    const values: unknown[] = [];
    const marker = (v: unknown): string => {
      values.push(v === undefined ? null : v);
      return `?`;
    };



    const columnsLocal: string[] = [`${columnId} as id`, `${columnTitle} as titulo`];

    for (const fieldLocal6 of fields) {

      const expression =
        fieldLocal6.tipo === "preco"
          ? precoNumero(`t.${quotarIdentificadorMysql(fieldLocal6.coluna)}`)
          : `t.${quotarIdentificadorMysql(fieldLocal6.coluna)}`;
      columnsLocal.push(`${expression} as ${quotarIdentificadorMysql(fieldLocal6.chave)}`);
    }



    const joins: string[] = [];


    const clauses: string[] = [];


    if (onlyShow?.coluna?.trim() && onlyShow.valor.trim().length > 0) {
      clauses.push(
        `${quotarIdentificadorMysql(onlyShow.coluna.trim())} = ${marker(onlyShow.valor.trim())}`,
      );
    }


    if (hide?.coluna?.trim() && hide.valores.length > 0) {
      const valuesHidden = hide.valores
        .map((v) => v.trim())
        .filter((v) => v.length > 0)
        .slice(0, 10);
      if (valuesHidden.length > 0) {
        const markers = valuesHidden.map((v) => marker(v)).join(", ");
        const column = quotarIdentificadorMysql(hide.coluna.trim());


        clauses.push(`(${column} is null or ${column} not in (${markers}))`);
      }
    }


    const b = (searchLocal ?? {}) as DirectTableSearch;
    const filtersLocal = b.filtros ?? {};
    for (const fieldLocal7 of fields) {
      const valueLocal = filtersLocal[fieldLocal7.chave];
      if (valueLocal === undefined) continue;
      if (fieldLocal7.filtro === "contem") {
        clauses.push(
          `lower(t.${quotarIdentificadorMysql(fieldLocal7.coluna)}) like ${marker(alvoDeLike(String(valueLocal)))} escape '!'`,
        );
      } else if (fieldLocal7.filtro === "igual") {
        clauses.push(
          `t.${quotarIdentificadorMysql(fieldLocal7.coluna)} = ${marker(String(valueLocal))}`,
        );
      } else if (fieldLocal7.filtro === "minimo") {
        clauses.push(`(${comparisonNumeric(fieldLocal7, "t")}) >= ${marker(valueLocal)}`);
      } else if (fieldLocal7.filtro === "maximo") {
        clauses.push(`(${comparisonNumeric(fieldLocal7, "t")}) <= ${marker(valueLocal)}`);
      }
    }


    const where = clauses.length > 0 ? `where ${clauses.join(" and ")}` : "";
    const sql = [
      `select ${columnsLocal.join(", ")}`,
      `from ${table} t`,
      ...joins,
      where,
      `order by ${columnId}`,
      `limit ${marker(limit ?? TETO_ITENS_TABELA_DIRETA)}`,
    ]
      .filter(Boolean)
      .join(" ");

    return { sql, valores: values };
  },
  tetoDeItens: TETO_ITENS_TABELA_DIRETA,
};
