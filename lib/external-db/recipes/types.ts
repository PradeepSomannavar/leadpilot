
import type { z } from "zod";

export type RecipeEngine = "mysql" | "postgres";
export type RecipeFamily = "woocommerce" | "wordpress" | "tabela-direta";

export interface RecipeDefinition {

  id: string;

  familia: RecipeFamily;

  motores: RecipeEngine[];

  rotulo: string;

  resumo?: string;

  descricao: string;

  parametrosFixos: z.ZodTypeAny;

  parametrosDaBusca: z.ZodTypeAny;

  descreverFiltros?: (fixed: unknown) => string;

  tabelas: (fixedLocal: unknown) => string[];

  colunas: (fixedLocal2: unknown) => Record<string, string[]>;

  montar: (fixedLocal3: unknown, search: unknown, limit: number) => { sql: string; valores: unknown[] };

  tetoDeItens: number;
}


export type BuiltRecipeQuery = { sql: string; valores: unknown[] };


export interface InstanciaDeReceita {
  id: string; // uuid
  receita: string;
  rotulo: string; // 1..80
  descricao: string; // 0..300
  fixos: unknown;
  ativa: boolean;
}
