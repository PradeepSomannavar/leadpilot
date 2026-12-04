
import type { z } from "zod";

export type MotorReceita = "mysql" | "postgres";
export type FamiliaReceita = "woocommerce" | "wordpress" | "tabela-direta";

export interface DefinicaoDeReceita {

  id: string;

  familia: FamiliaReceita;

  motores: MotorReceita[];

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


export type ConsultaMontadaReceita = { sql: string; valores: unknown[] };


export interface InstanciaDeReceita {
  id: string; // uuid
  receita: string;
  rotulo: string; // 1..80
  descricao: string; // 0..300
  fixos: unknown;
  ativa: boolean;
}
