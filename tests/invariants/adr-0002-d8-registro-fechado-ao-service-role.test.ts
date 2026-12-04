import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";


function attemptOperation(script: string): string {
  try {
    sql(script);
    return "";
  } catch (e) {
    const error = e as { stderr?: string; message?: string };
    return `${error.stderr ?? ""}${error.message ?? ""}`;
  }
}

describe("D8 — modulo_secoes_lgpd is only written by those who apply the schema", () => {
  it("No PostgREST role has registry write privileges", () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      for (const privilege of ["insert", "update", "delete", "truncate"]) {
        expect(
          sql(`
            select case when to_regrole('${role}') is null then 'sem-role'
                        when has_table_privilege('${role}', 'public.modulo_secoes_lgpd', '${privilege}')
                          then 'exposta'
                        else 'fechada' end;
          `),
          `modulo_secoes_lgpd com ${privilege} para ${role}`,
        ).toBe("fechada");
      }
    }
  });

  it("service_role fails to declare a section pointing to api_audit_log", () => {
    const error = attemptOperation(`
      set role service_role;
      insert into public.modulo_secoes_lgpd (modulo, tabela, ligacao, colunas)
        values ('sonda_intrusa', 'api_audit_log', 'true', '{action}');
    `);
    expect(error, "o service_role gravou uma seção no registro").toMatch(/permission denied/i);

    expect(sql(`select count(*) from public.modulo_secoes_lgpd where modulo = 'sonda_intrusa';`)).toBe("0");
  });
});
