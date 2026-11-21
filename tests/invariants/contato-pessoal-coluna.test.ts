import { describe, expect, it } from "vitest";

import { columnExists, indexExists, seedGov, sql, GOV_ORG } from "./gov-helpers";

const CONTATO_PROVA = "dddd1111-1111-4111-8111-111111111111";

describe("contato pessoal: coluna, default, índice e saída de campanha", () => {
  it("a coluna existe", () => {
    expect(columnExists("contacts", "is_personal")).toBe(true);
  });

  it("nasce desligado — default false NOT NULL", () => {
    const def = sql(
      `select column_default || '|' || is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'contacts' and column_name = 'is_personal';`,
    );
    expect(def).toBe("false|NO");
  });

  it("contato novo nasce operacional (sem precisar dizer)", () => {
    seedGov();
    sql(
      `insert into public.contacts (id, organization_id, display_name)
         values ('${CONTATO_PROVA}', '${GOV_ORG}', 'Prova pessoal')
         on conflict (id) do nothing;`,
    );
    const valor = sql(
      `select is_personal::text from public.contacts where id = '${CONTATO_PROVA}';`,
    );
    expect(valor).toBe("false");
  });

  it("índice parcial existe, só para os marcados", () => {
    expect(indexExists("idx_contacts_org_personal")).toBe(true);
    const def = sql(
      `select pg_get_indexdef(oid) from pg_class where relname = 'idx_contacts_org_personal';`,
    );
    expect(def).toContain("is_personal");
  });

  it("CHECK de destinatário de campanha aceita `personal`", () => {
    const def = sql(
      `select pg_get_constraintdef(oid) from pg_constraint where conname = 'campaign_recipients_status_check';`,
    );
    expect(def).toContain("personal");
  });
});
