import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

/** Roda um script esperando FALHA; devolve o texto do erro, ou "" se passou. */
function tentar(script: string): string {
  try {
    sql(script);
    return "";
  } catch (e) {
    const erro = e as { stderr?: string; message?: string };
    return `${erro.stderr ?? ""}${erro.message ?? ""}`;
  }
}

describe("D8 — modulo_secoes_lgpd só é escrito por quem aplica o schema", () => {
  it("nenhum papel do PostgREST tem privilégio de escrita no registro", () => {
    for (const papel of ["anon", "authenticated", "service_role"]) {
      for (const privilegio of ["insert", "update", "delete", "truncate"]) {
        expect(
          sql(`
            select case when to_regrole('${papel}') is null then 'sem-role'
                        when has_table_privilege('${papel}', 'public.modulo_secoes_lgpd', '${privilegio}')
                          then 'exposta'
                        else 'fechada' end;
          `),
          `modulo_secoes_lgpd com ${privilegio} para ${papel}`,
        ).toBe("fechada");
      }
    }
  });

  it("o service_role não consegue declarar uma seção apontando para api_audit_log", () => {
    const erro = tentar(`
      set role service_role;
      insert into public.modulo_secoes_lgpd (modulo, tabela, ligacao, colunas)
        values ('sonda_intrusa', 'api_audit_log', 'true', '{action}');
    `);
    expect(erro, "o service_role gravou uma seção no registro").toMatch(/permission denied/i);
    // Controle: a recusa foi de permissão, e nada entrou.
    expect(sql(`select count(*) from public.modulo_secoes_lgpd where modulo = 'sonda_intrusa';`)).toBe("0");
  });
});
