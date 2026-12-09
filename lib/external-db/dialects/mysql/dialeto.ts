import type { SourceRule } from "../../fontes";
import { createReadDialect, type Dialect } from "../../dialeto";
import type { ExternalConnection } from "../../types";
import { getMysqlPool } from "./conexao";
import { describeMysqlTable, listMysqlTables } from "./introspeccao";
import { executarReceitaMysql, readMysqlTable } from "./leitura";

export function createMysqlDialect(connection: ExternalConnection, rule: SourceRule): Dialect {
  const pool = getMysqlPool(connection);
  const databaseLocal = connection.database;
  return createReadDialect(
    {
      listarTabelas: () => listMysqlTables(pool, databaseLocal),
      descreverTabela: (schema, table) => describeMysqlTable(pool, databaseLocal, schema, table),
      lerTabela: (request, allowed, options) => readMysqlTable(pool, databaseLocal, request, allowed, options),
      schemaDasReceitas: () => databaseLocal,
      executarReceita: (query, optionsLocal) =>
        executarReceitaMysql(pool, databaseLocal, query, connection.maxResponseBytes, optionsLocal),
    },
    rule,
  );
}
