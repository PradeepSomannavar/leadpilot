import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error(
    "TEST_DB_CONTAINER not set — rode esta suíte via `pnpm test:db` (scripts/test-db.sh)",
  );
}
const containerName: string = container;

function sql(query: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"],
    { input: query, encoding: "utf8" },
  ).trim();
}

const TYPES = join(process.cwd(), "lib", "calendar", "tipos.ts");
const SOURCE = readFileSync(TYPES, "utf8");

function valuesOfTypeScript(symbol: string): string[] {
  const m = new RegExp(`export const ${symbol}\\s*=\\s*\\[([^\\]]*)\\]\\s*as const`, "m").exec(SOURCE);
  if (!m || m[1] === undefined) {
    throw new Error(
      `INSTRUMENTO: não achei 'export const ${symbol} = [...] as const' em lib/agenda/tipos.ts. ` +
        `Se a constante mudou de forma, conserte o extrator — não troque a constante por uma forma pior.`,
    );
  }
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1] as string);
}

function valuesOfDatabase(table: string, column: string): string[] {
  const def = sql(`
    select pg_get_constraintdef(c.oid)
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
     where c.conrelid = 'public.${table}'::regclass
       and c.contype = 'c'
       and a.attname = '${column}'
       and (pg_get_constraintdef(c.oid) like '%= ANY (ARRAY[%'
            or pg_get_constraintdef(c.oid) like '%= ''%''::text%')
       -- E NAO e uma constraint de REGRA DE NEGOCIO. A distincao nao e
       -- cosmetica: calendar_appointments_cancelamento_coerente menciona
       -- status = 'cancelled' e, para um extrator ingenuo, e indistinguivel de
       -- um vocabulario de um valor so. Vocabulario puro e UMA comparacao e nao
       -- tem conectivo; regra de negocio e sempre uma disjuncao de conjuncoes.
       -- Sem este filtro o extrator acha DUAS constraints na mesma coluna e se
       -- recusa a escolher, que foi exatamente o que ele fez quando rodei isto
       -- pela primeira vez.
       --
       -- LIKE e nao regex, de proposito: este texto vive dentro de um template
       -- literal, onde \s viraria s antes de chegar ao Postgres. Uma condicao
       -- que o banco recebe corrompida nao filtra nada e devolve verde.
       and pg_get_constraintdef(c.oid) not like '% AND %'
       and pg_get_constraintdef(c.oid) not like '% OR %'
     order by c.conname;
  `);
  const rows = def.split("\n").filter((l) => l.trim() !== "");
  if (rows.length === 0) {
    throw new Error(`INSTRUMENTO: ${table}.${column} não tem CHECK de conjunto no banco.`);
  }
  if (rows.length > 1) {
    throw new Error(
      `INSTRUMENTO: ${table}.${column} tem ${rows.length} CHECKs de conjunto. ` +
        `Deixe UM só de vocabulário e ponha a regra de negócio numa constraint separada.`,
    );
  }
  return [...(rows[0] as string).matchAll(/'([^']+)'::text/g)].map((x) => x[1] as string);
}


const PAIRS = [
  { tabela: "calendar_event_types", coluna: "category", simbolo: "CATEGORIAS_DE_AGENDAMENTO" },
  { tabela: "calendar_event_types", coluna: "location_kind", simbolo: "LOCAIS_DE_AGENDAMENTO" },
  { tabela: "calendar_appointments", coluna: "status", simbolo: "SITUACOES_DO_AGENDAMENTO" },
  { tabela: "calendar_appointments", coluna: "location_kind", simbolo: "LOCAIS_DE_AGENDAMENTO" },
  { tabela: "calendar_appointments", coluna: "created_by_kind", simbolo: "AUTORES_DO_AGENDAMENTO" },
  { tabela: "calendar_appointments", coluna: "source", simbolo: "ORIGENS_DO_AGENDAMENTO" },
  { tabela: "calendar_connections", coluna: "status", simbolo: "SITUACOES_DA_CONEXAO" },
  { tabela: "calendar_connections", coluna: "provider", simbolo: "PROVEDORES_DE_AGENDA" },
  { tabela: "calendar_external_events", coluna: "status", simbolo: "SITUACOES_EXTERNAS" },
  { tabela: "calendar_external_events", coluna: "transparency", simbolo: "TRANSPARENCIAS_EXTERNAS" },
] as const;

describe("agenda — the database vocabulary and TypeScript vocabulary are the same", () => {
  it("the peer list has not shrunk (void guard)", () => {


    expect(PAIRS.length).toBeGreaterThanOrEqual(10);
  });

  it.each(PAIRS)("$table / $column mirrors $symbol", ({ tabela: table, coluna: column, simbolo: symbol }) => {
    const database = valuesOfDatabase(table, column);
    const ts = valuesOfTypeScript(symbol);

    expect(database.length, `${table}.${column}: CHECK vazio no banco`).toBeGreaterThanOrEqual(1);
    expect(ts.length, `${symbol}: constante vazia no TypeScript`).toBeGreaterThanOrEqual(1);

    expect([...database].sort()).toEqual([...ts].sort());
  });
});

describe("agenda — connection speaks the SAME language as the integration that already existed", () => {
  it("calendar_connections.status has exactly the vocabulary of tenant_integrations.status", () => {
    const ofCalendar = valuesOfDatabase("calendar_connections", "status");
    const daIntegracao = valuesOfDatabase("tenant_integrations", "status");

    expect(daIntegracao.length).toBeGreaterThan(1);
    expect([...ofCalendar].sort()).toEqual([...daIntegracao].sort());
  });
});
