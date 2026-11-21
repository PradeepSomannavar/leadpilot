/** Comandos que o guia "Como criar um acesso só de leitura" mostra para MySQL. */
export const SQL_MYSQL_CRIAR_USUARIO =
  "CREATE USER 'crm_leitura'@'%' IDENTIFIED BY 'TROQUE_POR_UMA_SENHA_FORTE';";

export const SQL_MYSQL_CRIAR_E_LIBERAR_VIEW = [
  "CREATE VIEW NOME_DO_BANCO.vitrine_do_assistente AS",
  "  SELECT id, nome, preco",
  "  FROM DATABASE_NAME.PRODUCTS_TABLE",
  "  WHERE status = 'ativo';",
  "",
  "GRANT SELECT ON NOME_DO_BANCO.vitrine_do_assistente TO 'crm_leitura'@'%';",
].join("\n");
