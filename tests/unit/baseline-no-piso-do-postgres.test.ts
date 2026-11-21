import { readFileSync } from "node:fs";
import path from "node:path";

import { assert, describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "../..");
const BASELINE = path.join(RAIZ, "supabase/baseline.sql");

const ACIMA_DO_PISO: ReadonlyArray<{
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

function ocorrencias(sql: string, padrao: RegExp): number[] {
  const linhas: number[] = [];
  sql.split("\n").forEach((linha, i) => {
    // `lastIndex` de um regex /g é estado: sem zerar, a busca da linha N+1
    // começa de onde a da linha N parou e some com achados.
    padrao.lastIndex = 0;
    if (padrao.test(linha)) linhas.push(i + 1);
  });
  return linhas;
}

describe("o baseline fica no piso de Postgres que dizemos suportar", () => {
  const sql = readFileSync(BASELINE, "utf8");

  it("o arquivo foi lido de verdade — controle negativo antes de qualquer conclusão", () => {
    // Um `readFileSync` que devolvesse vazio faria TODOS os casos abaixo
    // passarem, medindo o nada. Duas âncoras: tamanho e um marco conhecido.
    expect(sql.length).toBeGreaterThan(500_000);
    expect(sql).toContain("public.organizations");
  });

  it.each(ACIMA_DO_PISO)("não usa $nome ($desde)", ({ nome, desde, padrao, saida }) => {
    const linhas = ocorrencias(sql, padrao);
    expect(
      linhas,
      linhas.length === 0
        ? ""
        : `supabase/baseline.sql usa ${nome}, que exige ${desde}, nas linhas ` +
          `${linhas.slice(0, 12).join(", ")}${linhas.length > 12 ? ` (+${linhas.length - 12})` : ""}.\n` +
          `O instalador aplica o baseline com ON_ERROR_STOP=1: um token que o servidor ` +
          `não conhece aborta o ARQUIVO INTEIRO e o clone fica sem schema.\n` +
          `Saída: ${saida}`,
    ).toEqual([]);
  });

  it("os padrões estão vivos — controle positivo, senão o gate mede o vazio", () => {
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

    for (const { nome, padrao } of ACIMA_DO_PISO) {
      const isca = iscas[nome];
      assert(isca !== undefined, `falta isca para "${nome}"`);
      expect(
        ocorrencias(isca, padrao),
        `o padrão de "${nome}" não reprovou a própria isca — ele está cego`,
      ).toEqual([1]);
    }
  });

  it("o piso declarado no config.toml acompanha", () => {
    const toml = readFileSync(path.join(RAIZ, "supabase/config.toml"), "utf8");
    expect(toml).toMatch(/^\s*major_version\s*=\s*15\s*$/m);
  });

  it("o gate de banco roda no piso, não acima dele", () => {
    const script = readFileSync(path.join(RAIZ, "scripts/test-db.sh"), "utf8");
    expect(script).toMatch(
      /^IMAGE="\$\{TEST_DB_IMAGE:-pgvector\/pgvector:pg15\}"$/m,
    );

    // O outro script de banco do repo sobe container pela mesma porta: default
    // diferente do piso criaria a mesma divergência por outro caminho.
    const comDados = readFileSync(
      path.join(RAIZ, "scripts/test-update-com-dados.sh"),
      "utf8",
    );
    expect(comDados).toMatch(
      /^IMAGE="\$\{TEST_DB_IMAGE:-pgvector\/pgvector:pg15\}"$/m,
    );
  });

  it("o CI cobre as DUAS majors, e não só o piso", () => {
    const ci = readFileSync(path.join(RAIZ, ".github/workflows/ci.yml"), "utf8");

    expect(ci).toMatch(/majors=\["15","17"\]/);
    expect(ci).toMatch(/majors=\["17"\]/);
    expect(ci, "a forma reduzida não pode ser o piso sozinho (#422)").not.toMatch(/majors=\["15"\]/);
    expect(ci).toMatch(/^\s*pg:\s*\$\{\{\s*fromJSON\(needs\.invariants-alcance\.outputs\.majors\)\s*\}\}\s*$/m);

    expect(ci).toMatch(/EVENTO.*!=.*pull_request/s);
    expect(ci).toMatch(/\[ "\$PISO" = "sim" \]/);

    // 2. A major da matriz CHEGA nos scripts. Sem esta linha as duas pernas
    //    sobem pg15 e a cobertura vira verde medindo a mesma coisa duas vezes.
    expect(ci).toMatch(
      /TEST_DB_IMAGE:\s*pgvector\/pgvector:pg\$\{\{\s*matrix\.pg\s*\}\}/,
    );

    // 3. O script que re-aplica o baseline sobre banco COM DADOS é invocado por
    //    um job — ele existia desde 2026-08-27 e nenhum workflow o chamava.
    expect(ci).toMatch(/run:\s*pnpm test:db:update\b/);

    expect(ci).toMatch(
      /^\s{2}invariants:\n\s+if: always\(\)\n\s+needs: \[invariants-alcance, invariants-majors\]/m,
    );
  });
});
