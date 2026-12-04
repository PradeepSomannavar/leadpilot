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

const QUERY_DEFAULT = join("supabase", "diagnostico", "demandas-derivadas-de-arquivada.sql");

function die(messageLocal: string): never {
  console.error(`erro: ${messageLocal}`);
  process.exit(2);
}

function argument(nameLocal: string): string | null {
  const index = process.argv.indexOf(nameLocal);
  if (index < 0) return null;
  const value = process.argv[index + 1];
  if (value === undefined || value.startsWith("--")) die(`${nameLocal} exige um valor`);
  return value;
}

const url = process.env.DATABASE_URL ?? process.env.SUPABASE_DB_URL ?? "";
if (url === "") {
  die("defina DATABASE_URL (ou SUPABASE_DB_URL) com a conexão do banco a medir");
}

const path = argument("--sql") ?? QUERY_DEFAULT;
if (!existsSync(path)) {
  die(
    `consulta não encontrada em '${path}' — rode da raiz do repositório ` +
      "ou passe --sql <caminho>",
  );
}

const queryLocal = lerConsultaDeArquivo(path);

conferirSomenteLeitura(queryLocal.sql);

const customer = new pg.Client({ connectionString: url });

async function measure(): Promise<void> {
  await customer.connect();
  try {

    await customer.query("begin transaction read only");
    await customer.query("set local statement_timeout = '120s'");
    const result = await customer.query(queryLocal.sql);
    conferirColunas(result.fields.map((field) => field.name));
    const summary = resumir(lerLinhas(result.rows as ReadonlyArray<Record<string, unknown>>));
    console.log(formatarTsv(summary));
    console.error(formatarRelatorio(summary, queryLocal));
    if (summary.porOrganizacao.length === 1) {
      console.error(
        "\naviso: uma única organização no resultado — se você conectou com papel sujeito a RLS,\n" +
          "        este número é só a sua organização, não a instalação inteira.",
      );
    }
  } finally {

    await customer.query("rollback").catch(() => undefined);
    await customer.end().catch(() => undefined);
  }
}

measure().catch((errorLocal: unknown) => {
  console.error(`erro: ${errorLocal instanceof Error ? errorLocal.message : String(errorLocal)}`);
  process.exit(1);
});
