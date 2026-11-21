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

/** Onde código de produção pode escrever no banco. `tests/` fica de fora de propósito. */
const RAIZES = ["app", "lib", "scripts"];

const DIVIDA_ACEITA: ReadonlyArray<{ arquivo: string; coluna: string; porque: string }> = [];

interface ColunaGerada {
  tabela: string;
  coluna: string;
  expressao: string;
}

async function colunasGeradas(): Promise<ColunaGerada[]> {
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

/** Arquivos de código de produção, via git (respeita .gitignore sozinho). */
function arquivosDeProducao(): string[] {
  const saida = execFileSync("git", ["ls-files", ...RAIZES], { encoding: "utf8" });
  return saida
    .split("\n")
    .filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f))
    .filter((f) => !f.endsWith("lib/database.types.ts")); // tipos gerados: declara, não escreve
}

function trechoBalanceado(texto: string, inicioParen: number): string {
  let nivel = 0;
  for (let i = inicioParen; i < texto.length; i++) {
    if (texto[i] === "(") nivel++;
    else if (texto[i] === ")") {
      nivel--;
      if (nivel === 0) return texto.slice(inicioParen, i + 1);
    }
  }
  return texto.slice(inicioParen);
}

function linhaDe(texto: string, indice: number): number {
  return texto.slice(0, indice).split("\n").length;
}

function escritasNoArquivo(conteudo: string, coluna: string): number[] {
  const achados = new Set<number>();
  const literal = new RegExp(`(^|[\\s{,])${coluna}\\s*:`, "m");

  // 1 · literal dentro de insert/update/upsert
  const chamada = /\.(insert|update|upsert)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = chamada.exec(conteudo)) !== null) {
    const abre = conteudo.indexOf("(", m.index);
    const bloco = trechoBalanceado(conteudo, abre);
    const dentro = bloco.match(literal);
    if (dentro && dentro.index !== undefined) achados.add(linhaDe(conteudo, abre + dentro.index));
  }

  // 2 · objeto montado campo a campo e depois entregue a insert/update/upsert
  const atrib = new RegExp(`\\b(\\w+)\\.${coluna}\\s*=[^=]`, "g");
  while ((m = atrib.exec(conteudo)) !== null) {
    const variavel = m[1]!;
    const entregue = new RegExp(`\\.(insert|update|upsert)\\s*\\(\\s*${variavel}\\b`);
    if (entregue.test(conteudo)) achados.add(linhaDe(conteudo, m.index));
  }

  return [...achados].sort((a, b) => a - b);
}

describe("colunas geradas", () => {
  it("o schema TEM colunas geradas — sem isto a varredura abaixo passa medindo nada", async () => {
    const cols = await colunasGeradas();
    expect(cols.length, "esperava colunas GENERATED no schema").toBeGreaterThan(0);
  });

  it("a varredura ENXERGA arquivos — controle positivo do outro lado", () => {
    const arquivos = arquivosDeProducao();
    expect(arquivos.length, "git ls-files não devolveu código de produção").toBeGreaterThan(100);
  });

  it("nenhum caminho de produção escreve numa coluna gerada", async () => {
    const cols = await colunasGeradas();
    const arquivos = arquivosDeProducao();
    const violacoes: string[] = [];

    for (const c of cols) {
      for (const arquivo of arquivos) {
        const conteudo = fs.readFileSync(path.join(process.cwd(), arquivo), "utf8");
        for (const linha of escritasNoArquivo(conteudo, c.coluna)) {
          const aceita = DIVIDA_ACEITA.some((d) => d.arquivo === arquivo && d.coluna === c.coluna);
          if (!aceita) {
            violacoes.push(
              `${arquivo}:${linha} escreve em ${c.tabela}.${c.coluna} — ` +
                `coluna GERADA (${c.expressao}). O Postgres aborta a instrução INTEIRA (428C9).`,
            );
          }
        }
      }
    }

    expect(violacoes, `\n${violacoes.join("\n")}\n`).toEqual([]);
  });

  it("o Postgres REALMENTE recusa — a premissa deste gate, medida e não presumida", async () => {
    const cols = await colunasGeradas();
    const alvo = cols.find((c) => c.tabela === "contacts" && c.coluna === "email_normalized") ?? cols[0]!;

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

    // O que o código fazia: escrever na derivada junto com a origem.
    await expect(
      pool.query(`update contacts set email = $2, ${alvo.coluna} = $2 where id = $1`, [id, "depois@exemplo.com"]),
      "atribuir a coluna gerada tem de ser recusado",
    ).rejects.toThrow(/can only be updated to DEFAULT|generated column/i);

    // O que ele faz agora: escrever só a origem — e a derivada acompanha.
    await pool.query("update contacts set email = $2 where id = $1", [id, "DEPOIS@Exemplo.com"]);
    const { rows: depois } = await pool.query<{ email: string; email_normalized: string }>(
      "select email, email_normalized from contacts where id = $1",
      [id],
    );
    expect(depois[0]!.email).toBe("DEPOIS@Exemplo.com");
    // A prova de que não se perde nada ao parar de escrever: o banco deriva.
    expect(depois[0]!.email_normalized).toBe("depois@exemplo.com");

    await pool.query("delete from organizations where id = '9e2e7a00-0000-4000-8000-000000000001'");
  });
});
