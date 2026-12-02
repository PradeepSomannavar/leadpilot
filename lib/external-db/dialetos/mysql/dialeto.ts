import type { RegraDeFontes } from "../../fontes";
import { criarDialetoDeLeitura, type Dialeto } from "../../dialeto";
import type { ConexaoExterna } from "../../types";
import { obterPoolMysql } from "./conexao";
import { descreverTabelaMysql, listarTabelasMysql } from "./introspeccao";
import { executarReceitaMysql, lerTabelaMysql } from "./leitura";

export function criarDialetoMysql(connection: ConexaoExterna, rule: RegraDeFontes): Dialeto {
  const pool = obterPoolMysql(connection);
  const databaseLocal = connection.database;
  return criarDialetoDeLeitura(
    {
      listarTabelas: () => listarTabelasMysql(pool, databaseLocal),
      descreverTabela: (schema, table) => descreverTabelaMysql(pool, databaseLocal, schema, table),
      lerTabela: (request, allowed, options) => lerTabelaMysql(pool, databaseLocal, request, allowed, options),
      schemaDasReceitas: () => databaseLocal,
      executarReceita: (query, optionsLocal) =>
        executarReceitaMysql(pool, databaseLocal, query, connection.maxResponseBytes, optionsLocal),
    },
    rule,
  );
}
