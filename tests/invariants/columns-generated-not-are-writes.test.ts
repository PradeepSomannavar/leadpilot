import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

afterAll(async () => {
  await pool.end();
});


const RAIZES = ["app", "lib", "scripts"];

const DEBT_ACCEPT: ReadonlyArray<{ arquivo: string; coluna: string; porque: string }> = [];

interface ColumnGenerated {
  tabela: string;
  coluna: string;
  expressao: string;
}

async function columnsGenerated(): Promise<ColumnGenerated[]> {
  const { rows } = await pool.query<{ table_name: string; column_name: string; generation_expression: string }>(
    `select table_name, column_name, generation_expression
       from information_schema.columns
      where table_schema = 'public' and is_generated = 'ALWAYS'
      order by table_name, column_name`,
  );
  return rows.map((r) => ({
    tabela: r.table_name,
    coluna: r.column_name,
    expressao: r.generation_expression,
  }));
}


function filesOfProduction(): string[] {
  const output = execFileSync("git", ["ls-files", ...RAIZES], { encoding: "utf8" });
  return output
    .split("\n")
    .filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f))
    .filter((f) => !f.endsWith("lib/database.types.ts"));
}

function excerptBalanceado(text: string, startParen: number): string {
  let level = 0;
  for (let i = startParen; i < text.length; i++) {
    if (text[i] === "(") level++;
    else if (text[i] === ")") {
      level--;
      if (level === 0) return text.slice(startParen, i + 1);
    }
  }
  return text.slice(startParen);
}

function rowOf(text: string, index: number): number {
  return text.slice(0, index).split("\n").length;
}

function writesInFile(content: string, column: string): number[] {
  const found = new Set<number>();
  const literal = new RegExp(`(^|[\\s{,])${column}\\s*:`, "m");


  const call = /\.(insert|update|upsert)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = call.exec(content)) !== null) {
    const opens = content.indexOf("(", m.index);
    const block = excerptBalanceado(content, opens);
    const inside = block.match(literal);
    if (inside && inside.index !== undefined) found.add(rowOf(content, opens + inside.index));
  }


  const atrib = new RegExp(`\\b(\\w+)\\.${column}\\s*=[^=]`, "g");
  while ((m = atrib.exec(content)) !== null) {
    const variable = m[1]!;
    const delivered = new RegExp(`\\.(insert|update|upsert)\\s*\\(\\s*${variable}\\b`);
    if (delivered.test(content)) found.add(rowOf(content, m.index));
  }

  return [...found].sort((a, b) => a - b);
}

describe("generated columns", () => {
  it("the schema HAS generated columns — without this the scan below measures nothing", async () => {
    const cols = await columnsGenerated();
    expect(cols.length, "esperava colunas GENERATED no schema").toBeGreaterThan(0);
  });

  it("the scan SEES files — positive control on the other side", () => {
    const files = filesOfProduction();
    expect(files.length, "git ls-files não devolveu código de produção").toBeGreaterThan(100);
  });

  it("no production path writes to a generated column", async () => {
    const cols = await columnsGenerated();
    const files = filesOfProduction();
    const contents = new Map(files.map((file) => [file, fs.readFileSync(path.join(process.cwd(), file), "utf8")]));
    const violations: string[] = [];

    for (const c of cols) {
      for (const file of files) {
        const content = contents.get(file)!;
        for (const row of writesInFile(content, c.coluna)) {
          const accept = DEBT_ACCEPT.some((d) => d.arquivo === file && d.coluna === c.coluna);
          if (!accept) {
            violations.push(
              `${file}:${row} escreve em ${c.tabela}.${c.coluna} — ` +
                `coluna GERADA (${c.expressao}). O Postgres aborta a instrução INTEIRA (428C9).`,
            );
          }
        }
      }
    }

    expect(violations, `\n${violations.join("\n")}\n`).toEqual([]);
  });

  it("Postgres REALLY refuses — the premise of this gate, measured and not assumed", async () => {
    const cols = await columnsGenerated();
    const target = cols.find((c) => c.tabela === "contacts" && c.coluna === "email_normalized") ?? cols[0]!;

    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name)
       values ('9e2e7a00-0000-4000-8000-000000000001', 'org-coluna-gerada', 'Gerada LTDA', 'Gerada')
       on conflict (id) do nothing`,
    );
    const { rows } = await pool.query<{ id: string }>(
      `insert into contacts (organization_id, display_name, source, email)
       values ('9e2e7a00-0000-4000-8000-000000000001', 'Alvo da coluna gerada', 'manual', 'antes@exemplo.com')
       returning id`,
    );
    const id = rows[0]!.id;


    await expect(
      pool.query(`update contacts set email = $2, ${target.coluna} = $2 where id = $1`, [id, "depois@exemplo.com"]),
      "atribuir a coluna gerada tem de ser recusado",
    ).rejects.toThrow(/can only be updated to DEFAULT|generated column/i);


    await pool.query("update contacts set email = $2 where id = $1", [id, "DEPOIS@Exemplo.com"]);
    const { rows: after } = await pool.query<{ email: string; email_normalized: string }>(
      "select email, email_normalized from contacts where id = $1",
      [id],
    );
    expect(after[0]!.email).toBe("DEPOIS@Exemplo.com");

    expect(after[0]!.email_normalized).toBe("depois@exemplo.com");

    await pool.query("delete from organizations where id = '9e2e7a00-0000-4000-8000-000000000001'");
  });
});
