
import type pg from "pg";

import { aplicarAoCatalogo, colunasLiberadas, tabelaLiberada, type RegraDeFontes } from "./fontes";
import { descreverTabela, listarTabelas } from "./introspeccao";
import { LeituraInvalidaError, lerTabela, type ResultadoDeLeitura } from "./leitura";
import { validarConsultaDeReceita } from "./receitas/validador";
import type { PedidoDeLeitura, TabelaExterna } from "./types";


export class FonteNaoLiberadaError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "FonteNaoLiberadaError";
  }
}

export interface Dialeto {

  listarTabelas(): Promise<TabelaExterna[]>;

  colunasDaTabela(schema: string, table: string): Promise<Set<string> | null>;
  lerTabela(
    request: PedidoDeLeitura,
    allowed: ReadonlySet<string>,
    options?: { limiteMax?: number },
  ): Promise<ResultadoDeLeitura>;

  catalogoCompleto(): Promise<TabelaExterna[]>;

  schemaDasReceitas(): string;

  executarReceita(
    query: { sql: string; valores: unknown[]; tabelas: string[]; colunasPorTabela: Record<string, string[]> },
    optionsLocal: { limiteMax: number },
  ): Promise<ResultadoDeLeitura & { truncado: boolean }>;
}


export interface OperacoesDoMotor {
  listarTabelas(): Promise<TabelaExterna[]>;
  descreverTabela(schema: string, tableLocal: string): Promise<TabelaExterna | null>;
  lerTabela(
    requestLocal: PedidoDeLeitura,
    allowedLocal: ReadonlySet<string>,
    optionsLocal2?: { limiteMax?: number },
  ): Promise<ResultadoDeLeitura>;

  schemaDasReceitas(): string;
  executarReceita(
    queryLocal: { sql: string; valores: unknown[]; tabelas: string[]; colunasPorTabela: Record<string, string[]> },
    optionsLocal3: { limiteMax: number },
  ): Promise<ResultadoDeLeitura & { truncado: boolean }>;
}

export function criarDialetoDeLeitura(op: OperacoesDoMotor, rule: RegraDeFontes): Dialeto {
  return {
    catalogoCompleto: () => op.listarTabelas(),
    schemaDasReceitas: () => op.schemaDasReceitas(),

    listarTabelas: async () => aplicarAoCatalogo(rule, await op.listarTabelas()),

    colunasDaTabela: async (schema, tableLocal2) => {

      if (!tabelaLiberada(rule, schema, tableLocal2)) return null;
      return colunasLiberadas(rule, await op.descreverTabela(schema, tableLocal2));
    },

    lerTabela: async (requestLocal2, allowedLocal2, optionsLocal4) => {
      if (!tabelaLiberada(rule, requestLocal2.schema, requestLocal2.tabela)) {
        throw new FonteNaoLiberadaError("fonte_nao_liberada");
      }
      if (rule.modo === "list") {

        if (allowedLocal2.size === 0) throw new FonteNaoLiberadaError("sem_colunas_liberadas");

        const columns = requestLocal2.colunas.length === 0 ? [...allowedLocal2] : requestLocal2.colunas;
        return op.lerTabela({ ...requestLocal2, colunas: columns }, allowedLocal2, optionsLocal4);
      }
      return op.lerTabela(requestLocal2, allowedLocal2, optionsLocal4);
    },

    executarReceita: async (queryLocal2, optionsLocal5) => {


      const schema = op.schemaDasReceitas();



      for (const tableLocal3 of queryLocal2.tabelas) {
        if (!tabelaLiberada(rule, schema, tableLocal3)) {
          throw new FonteNaoLiberadaError("fonte_nao_liberada");
        }
      }



      if (rule.modo === "list") {
        for (const tableLocal4 of queryLocal2.tabelas) {
          const columnsAllowed = colunasLiberadas(
            rule,
            await op.descreverTabela(schema, tableLocal4),
          );
          if (columnsAllowed === null || columnsAllowed.size === 0) {
            throw new FonteNaoLiberadaError("sem_colunas_liberadas");
          }
          const columnsFromRecipe = queryLocal2.colunasPorTabela[tableLocal4] ?? [];
          for (const column of columnsFromRecipe) {
            if (!columnsAllowed.has(column)) {
              throw new FonteNaoLiberadaError("sem_colunas_liberadas");
            }
          }
        }
      }


      validarConsultaDeReceita(queryLocal2.sql, queryLocal2.tabelas);

      return op.executarReceita(queryLocal2, optionsLocal5);
    },
  };
}

export function criarDialetoPostgres(pool: pg.Pool, ruleLocal: RegraDeFontes): Dialeto {
  return criarDialetoDeLeitura(
    {
      listarTabelas: () => listarTabelas(pool),
      descreverTabela: (schema, tableLocal5) => descreverTabela(pool, schema, tableLocal5),
      lerTabela: (requestLocal3, allowedLocal3, optionsLocal6) => lerTabela(pool, requestLocal3, allowedLocal3, optionsLocal6),
      schemaDasReceitas: () => {
        throw new LeituraInvalidaError("receita_nao_suportada_no_motor");
      },
      executarReceita: async () => {
        throw new LeituraInvalidaError("receita_nao_suportada_no_motor");
      },
    },
    ruleLocal,
  );
}
