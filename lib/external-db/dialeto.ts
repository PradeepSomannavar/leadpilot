
import type pg from "pg";

import { applyToCatalog, allowedColumns, isTableAllowed, type SourceRule } from "./fontes";
import { describeTable, listTables } from "./introspeccao";
import { InvalidReadError, readTable, type ReadResult } from "./leitura";
import { validateRecipeQuery } from "./receitas/validador";
import type { ReadRequest, ExternalTable } from "./types";


export class SourceNotAllowedError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "FonteNaoLiberadaError";
  }
}

export interface Dialect {

  listarTabelas(): Promise<ExternalTable[]>;

  colunasDaTabela(schema: string, table: string): Promise<Set<string> | null>;
  lerTabela(
    request: ReadRequest,
    allowed: ReadonlySet<string>,
    options?: { limiteMax?: number },
  ): Promise<ReadResult>;

  catalogoCompleto(): Promise<ExternalTable[]>;

  schemaDasReceitas(): string;

  executarReceita(
    query: { sql: string; valores: unknown[]; tabelas: string[]; colunasPorTabela: Record<string, string[]> },
    optionsLocal: { limiteMax: number },
  ): Promise<ReadResult & { truncado: boolean }>;
}


export interface EngineOperations {
  listarTabelas(): Promise<ExternalTable[]>;
  descreverTabela(schema: string, tableLocal: string): Promise<ExternalTable | null>;
  lerTabela(
    requestLocal: ReadRequest,
    allowedLocal: ReadonlySet<string>,
    optionsLocal2?: { limiteMax?: number },
  ): Promise<ReadResult>;

  schemaDasReceitas(): string;
  executarReceita(
    queryLocal: { sql: string; valores: unknown[]; tabelas: string[]; colunasPorTabela: Record<string, string[]> },
    optionsLocal3: { limiteMax: number },
  ): Promise<ReadResult & { truncado: boolean }>;
}

export function createReadDialect(op: EngineOperations, rule: SourceRule): Dialect {
  return {
    catalogoCompleto: () => op.listarTabelas(),
    schemaDasReceitas: () => op.schemaDasReceitas(),

    listarTabelas: async () => applyToCatalog(rule, await op.listarTabelas()),

    colunasDaTabela: async (schema, tableLocal2) => {

      if (!isTableAllowed(rule, schema, tableLocal2)) return null;
      return allowedColumns(rule, await op.descreverTabela(schema, tableLocal2));
    },

    lerTabela: async (requestLocal2, allowedLocal2, optionsLocal4) => {
      if (!isTableAllowed(rule, requestLocal2.schema, requestLocal2.tabela)) {
        throw new SourceNotAllowedError("fonte_nao_liberada");
      }
      if (rule.modo === "list") {

        if (allowedLocal2.size === 0) throw new SourceNotAllowedError("sem_colunas_liberadas");

        const columns = requestLocal2.colunas.length === 0 ? [...allowedLocal2] : requestLocal2.colunas;
        return op.lerTabela({ ...requestLocal2, colunas: columns }, allowedLocal2, optionsLocal4);
      }
      return op.lerTabela(requestLocal2, allowedLocal2, optionsLocal4);
    },

    executarReceita: async (queryLocal2, optionsLocal5) => {


      const schema = op.schemaDasReceitas();



      for (const tableLocal3 of queryLocal2.tabelas) {
        if (!isTableAllowed(rule, schema, tableLocal3)) {
          throw new SourceNotAllowedError("fonte_nao_liberada");
        }
      }



      if (rule.modo === "list") {
        for (const tableLocal4 of queryLocal2.tabelas) {
          const columnsAllowed = allowedColumns(
            rule,
            await op.descreverTabela(schema, tableLocal4),
          );
          if (columnsAllowed === null || columnsAllowed.size === 0) {
            throw new SourceNotAllowedError("sem_colunas_liberadas");
          }
          const columnsFromRecipe = queryLocal2.colunasPorTabela[tableLocal4] ?? [];
          for (const column of columnsFromRecipe) {
            if (!columnsAllowed.has(column)) {
              throw new SourceNotAllowedError("sem_colunas_liberadas");
            }
          }
        }
      }


      validateRecipeQuery(queryLocal2.sql, queryLocal2.tabelas);

      return op.executarReceita(queryLocal2, optionsLocal5);
    },
  };
}

export function createPostgresDialect(pool: pg.Pool, ruleLocal: SourceRule): Dialect {
  return createReadDialect(
    {
      listarTabelas: () => listTables(pool),
      descreverTabela: (schema, tableLocal5) => describeTable(pool, schema, tableLocal5),
      lerTabela: (requestLocal3, allowedLocal3, optionsLocal6) => readTable(pool, requestLocal3, allowedLocal3, optionsLocal6),
      schemaDasReceitas: () => {
        throw new InvalidReadError("receita_nao_suportada_no_motor");
      },
      executarReceita: async () => {
        throw new InvalidReadError("receita_nao_suportada_no_motor");
      },
    },
    ruleLocal,
  );
}
