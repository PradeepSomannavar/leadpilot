import { describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const TABELA = "crm_proposal_counters";

function erroSob(papel: string, comando: string): string | null {
  try {
    sql(`set role ${papel};\n${comando};\nreset role;`);
    return null;
  } catch (err) {
    return motivoDoErro(err);
  }
}

function esperaBarrado(papel: string, comando: string): void {
  const erro = erroSob(papel, comando);
  expect(erro, `\`${papel}\` executou "${comando}" SEM erro — a tabela está exposta`).not.toBeNull();
  expect(erro).toContain("permission denied");
}

describe(`o PostgREST não serve \`${TABELA}\``, () => {
  it("`authenticated` é BARRADO ao ler — permission denied, não zero linhas", () => {
    esperaBarrado("authenticated", `select * from public.${TABELA} limit 1`);
  });

  it("`authenticated` é BARRADO ao escrever", () => {
    esperaBarrado(
      "authenticated",
      `insert into public.${TABELA} (organization_id, ano, ultimo_numero) values (gen_random_uuid(), 2099, 1)`,
    );
  });

  it("`anon` é BARRADO ao ler — permission denied, não zero linhas", () => {
    esperaBarrado("anon", `select * from public.${TABELA} limit 1`);
  });

  it("RLS continua LIGADA na tabela (a ausência de policy não é a única trava)", () => {
    const ligada = sql(`
      select relrowsecurity from pg_class
       where relnamespace = 'public'::regnamespace and relname = '${TABELA}';
    `).trim();
    expect(ligada).toBe("t");
  });
});
