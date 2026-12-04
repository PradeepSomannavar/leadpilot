import { readFileSync } from "node:fs";
import path from "node:path";

import { assert, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const BASELINE = path.join(ROOT, "supabase/baseline.sql");

const ABOVE_OF_FLOOR: ReadonlyArray<{
  nome: string;
  desde: string;
  padrao: RegExp;
  saida: string;
}> = [
  {
    nome: "GRANT … MAINTAIN",
    desde: "pg17",
    padrao: /\bMAINTAIN\b/g,
    saida:
      "remova só o token da lista de privilégios (`,MAINTAIN` → nada). " +
      "Ele concede VACUUM/ANALYZE/REINDEX e nenhum código usa; o append-only " +
      "das tabelas de auditoria vem da AUSÊNCIA de UPDATE/DELETE, não daqui.",
  },
  {
    nome: "JSON_TABLE / JSON_VALUE / JSON_QUERY / JSON_EXISTS",
    desde: "pg17",
    padrao: /\bJSON_(TABLE|VALUE|QUERY|EXISTS)\s*\(/gi,
    saida: "reescreva com os operadores jsonb clássicos (`->`, `->>`, `jsonb_path_query`).",
  },
  {
    nome: "random() com dois argumentos",
    desde: "pg17",
    padrao: /\brandom\s*\([^)]+,/gi,
    saida: "use `random()` sem argumentos e faça a escala em SQL.",
  },
  {
    nome: "COPY … ON_ERROR",
    desde: "pg17",
    padrao: /\bON_ERROR\s+(ignore|stop)\b/gi,
    saida: "o baseline não deveria carregar dados por COPY tolerante a erro.",
  },
  {
    nome: "SPLIT PARTITION / MERGE PARTITIONS",
    desde: "pg17",
    padrao: /\b(SPLIT\s+PARTITION|MERGE\s+PARTITIONS)\b/gi,
    saida: "o schema não tem partições; se passar a ter, o piso sobe junto.",
  },
  {
    nome: "uuid_extract_timestamp / to_bin / to_oct / pg_basetype",
    desde: "pg17",
    padrao: /\b(uuid_extract_timestamp|to_bin|to_oct|pg_basetype)\s*\(/gi,
    saida: "calcule na aplicação, não no schema.",
  },
  {
    nome: "SYSTEM_USER",
    desde: "pg16",
    padrao: /\bSYSTEM_USER\b/g,
    saida: "use `current_user` / `session_user`.",
  },
  {
    nome: "pg_input_is_valid",
    desde: "pg16",
    padrao: /\bpg_input_is_valid\s*\(/gi,
    saida: "valide com CHECK explícito ou na aplicação.",
  },
  {
    nome: "any_value / array_shuffle / array_sample",
    desde: "pg16",
    padrao: /\b(any_value|array_shuffle|array_sample)\s*\(/gi,
    saida: "use min()/max() ou ordene na aplicação.",
  },
];

function incidents(sql: string, padrao: RegExp): number[] {
  const rows: number[] = [];
  sql.split("\n").forEach((row, i) => {


    padrao.lastIndex = 0;
    if (padrao.test(row)) rows.push(i + 1);
  });
  return rows;
}

describe("the baseline is on the Postgres floor that we claim to support", () => {
  const sql = readFileSync(BASELINE, "utf8");

  it("the file was actually read — negative control before any conclusions", () => {


    expect(sql.length).toBeGreaterThan(500_000);
    expect(sql).toContain("public.organizations");
  });

  it.each(ABOVE_OF_FLOOR)("does not use $nome ($since)", ({ nome: name, desde: since, padrao, saida: output }) => {
    const rows = incidents(sql, padrao);
    expect(
      rows,
      rows.length === 0
        ? ""
        : `supabase/baseline.sql usa ${name}, que exige ${since}, nas linhas ` +
          `${rows.slice(0, 12).join(", ")}${rows.length > 12 ? ` (+${rows.length - 12})` : ""}.\n` +
          `O instalador aplica o baseline com ON_ERROR_STOP=1: um token que o servidor ` +
          `não conhece aborta o ARQUIVO INTEIRO e o clone fica sem schema.\n` +
          `Saída: ${output}`,
    ).toEqual([]);
  });

  it("patterns are alive — positive control, otherwise gate measures void", () => {
    const iscas: Record<string, string> = {
      "GRANT … MAINTAIN": 'GRANT SELECT,MAINTAIN ON TABLE "public"."x" TO "anon";',
      "JSON_TABLE / JSON_VALUE / JSON_QUERY / JSON_EXISTS": "select JSON_VALUE(a, '$.b') from t;",
      "random() com dois argumentos": "select random(1, 10);",
      "COPY … ON_ERROR": "COPY t FROM stdin WITH (ON_ERROR ignore);",
      "SPLIT PARTITION / MERGE PARTITIONS": "ALTER TABLE t SPLIT PARTITION p INTO (x);",
      "uuid_extract_timestamp / to_bin / to_oct / pg_basetype": "select to_bin(42);",
      SYSTEM_USER: "select SYSTEM_USER;",
      pg_input_is_valid: "select pg_input_is_valid('x', 'integer');",
      "any_value / array_shuffle / array_sample": "select any_value(x) from t;",
    };

    for (const { nome: name, padrao } of ABOVE_OF_FLOOR) {
      const isca = iscas[name];
      assert(isca !== undefined, `falta isca para "${name}"`);
      expect(
        incidents(isca, padrao),
        `o padrão de "${name}" não reprovou a própria isca — ele está cego`,
      ).toEqual([1]);
    }
  });

  it("the floor declared in config.toml follows", () => {
    const toml = readFileSync(path.join(ROOT, "supabase/config.toml"), "utf8");
    expect(toml).toMatch(/^\s*major_version\s*=\s*15\s*$/m);
  });

  it("the bank gate rotates on the floor, not above it", () => {
    const script = readFileSync(path.join(ROOT, "scripts/test-db.sh"), "utf8");
    expect(script).toMatch(
      /^IMAGE="\$\{TEST_DB_IMAGE:-pgvector\/pgvector:pg15\}"$/m,
    );



    const withDate = readFileSync(
      path.join(ROOT, "scripts/test-update-com-dados.sh"),
      "utf8",
    );
    expect(withDate).toMatch(
      /^IMAGE="\$\{TEST_DB_IMAGE:-pgvector\/pgvector:pg15\}"$/m,
    );
  });

  it("the CI covers BOTH majors, not just the floor", () => {
    const ci = readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");

    expect(ci).toMatch(/majors=\["15","17"\]/);
    expect(ci).toMatch(/majors=\["17"\]/);
    expect(ci, "a forma reduzida não pode ser o piso sozinho (#422)").not.toMatch(/majors=\["15"\]/);
    expect(ci).toMatch(/^\s*pg:\s*\$\{\{\s*fromJSON\(needs\.invariants-alcance\.outputs\.majors\)\s*\}\}\s*$/m);

    expect(ci).toMatch(/EVENTO.*!=.*pull_request/s);
    expect(ci).toMatch(/\[ "\$PISO" = "sim" \]/);



    expect(ci).toMatch(
      /TEST_DB_IMAGE:\s*pgvector\/pgvector:pg\$\{\{\s*matrix\.pg\s*\}\}/,
    );



    expect(ci).toMatch(/run:\s*pnpm test:db:update\b/);

    expect(ci).toMatch(
      /^\s{2}invariants:\n\s+if: always\(\)\n\s+needs: \[invariants-alcance, invariants-majors\]/m,
    );
  });
});
