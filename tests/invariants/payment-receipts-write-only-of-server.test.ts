import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

describe("payment_receipts: the user session reads and does not write", () => {
  it("authenticated and anon do not have insert, update, delete or truncate", () => {
    for (const role of ["anon", "authenticated"]) {
      for (const privilege of ["insert", "update", "delete", "truncate"]) {
        expect(
          sql(`
            select case when to_regrole('${role}') is null then 'sem-role'
                        when has_table_privilege('${role}', 'public.pagamento_recebimentos', '${privilege}')
                          then 'exposta'
                        else 'fechada' end;
          `),
          `pagamento_recebimentos com ${privilege} para ${role}`,
        ).toBe("fechada");
      }
    }
  });

  it("control: authenticated reads, and the server writes", () => {
    expect(sql(`select has_table_privilege('authenticated', 'public.pagamento_recebimentos', 'select');`)).toBe("t");
    expect(sql(`select has_table_privilege('service_role', 'public.pagamento_recebimentos', 'update');`)).toBe("t");
  });

  it("no write policy for the session", () => {
    expect(
      sql(`
        select count(*) from pg_policies
         where schemaname = 'public' and tablename = 'pagamento_recebimentos' and cmd <> 'SELECT';
      `),
    ).toBe("0");
  });
});
