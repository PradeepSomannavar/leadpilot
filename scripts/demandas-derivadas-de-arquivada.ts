/**
 * Diagnóstico SOMENTE-LEITURA das demandas abertas derivadas de conversa
 * arquivada (#2992).
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

import pg from "pg";

import {
  conferirColunas,
  conferirSomenteLeitura,
  formatarRelatorio,
  formatarTsv,
  lerConsultaDeArquivo,
  lerLinhas,
  resumir,
} from "./demandas-derivadas-de-arquivada.leitura";

const CONSULTA_PADRAO = join("supabase", "diagnostico", "demandas-derivadas-de-arquivada.sql");

function morrer(mensagem: string): never {
  console.error(`erro: ${mensagem}`);
  process.exit(2);
}

function argumento(nome: string): string | null {
  const indice = process.argv.indexOf(nome);
  if (indice < 0) return null;
  const valor = process.argv[indice + 1];
  if (valor === undefined || valor.startsWith("--")) morrer(`${nome} exige um valor`);
  return valor;
}

const url = process.env.DATABASE_URL ?? process.env.SUPABASE_DB_URL ?? "";
if (url === "") {
  morrer("defina DATABASE_URL (ou SUPABASE_DB_URL) com a conexão do banco a medir");
}

const caminho = argumento("--sql") ?? CONSULTA_PADRAO;
if (!existsSync(caminho)) {
  morrer(
    `consulta não encontrada em '${caminho}' — rode da raiz do repositório ` +
      "ou passe --sql <caminho>",
  );
}

const consulta = lerConsultaDeArquivo(caminho);
// ANTES da conexão: termo com escrita não chega a rodar.
conferirSomenteLeitura(consulta.sql);

const cliente = new pg.Client({ connectionString: url });

async function medir(): Promise<void> {
  await cliente.connect();
  try {
    // O PONTO: o banco recusa qualquer escrita nesta transação.
    await cliente.query("begin transaction read only");
    await cliente.query("set local statement_timeout = '120s'");
    const resultado = await cliente.query(consulta.sql);
    conferirColunas(resultado.fields.map((campo) => campo.name));
    const resumo = resumir(lerLinhas(resultado.rows as ReadonlyArray<Record<string, unknown>>));
    console.log(formatarTsv(resumo));
    console.error(formatarRelatorio(resumo, consulta));
    if (resumo.porOrganizacao.length === 1) {
      console.error(
        "\naviso: uma única organização no resultado — se você conectou com papel sujeito a RLS,\n" +
          "        este número é só a sua organização, não a instalação inteira.",
      );
    }
  } finally {
    // Rollback explícito: nada desta sessão fica, nem por acidente.
    await cliente.query("rollback").catch(() => undefined);
    await cliente.end().catch(() => undefined);
  }
}

medir().catch((erro: unknown) => {
  console.error(`erro: ${erro instanceof Error ? erro.message : String(erro)}`);
  process.exit(1);
});
