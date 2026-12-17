import { describe, expect, it } from "vitest";

import { columnExists, indexExists, seedGov, sql, GOV_ORG } from "./gov-helpers";

const CONTACTPROVA = "dddd1111-1111-4111-8111-111111111111";

describe("personal contact: column, default, index and campaign output", () => {
  it("the column exists", () => {
    expect(columnExists("contacts", "is_personal")).toBe(true);
  });

  it("born turned off — default false NOT NULL", () => {
    const def = sql(
      `select column_default || '|' || is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'contacts' and column_name = 'is_personal';`,
    );
    expect(def).toBe("false|NO");
  });

  it("new contact is operational (without needing to say)", () => {
    seedGov();
    sql(
      `insert into public.contacts (id, organization_id, display_name)
         values ('${CONTACTPROVA}', '${GOV_ORG}', 'Prova pessoal')
         on conflict (id) do nothing;`,
    );
    const value = sql(
      `select is_personal::text from public.contacts where id = '${CONTACTPROVA}';`,
    );
    expect(value).toBe("false");
  });

  it("partial index exists, only for those marked", () => {
    expect(indexExists("idx_contacts_org_personal")).toBe(true);
    const def = sql(
      `select pg_get_indexdef(oid) from pg_class where relname = 'idx_contacts_org_personal';`,
    );
    expect(def).toContain("is_personal");
  });

  it("Campaign recipient CHECK accepted `personal`", () => {
    const def = sql(
      `select pg_get_constraintdef(oid) from pg_constraint where conname = 'campaign_recipients_status_check';`,
    );
    expect(def).toContain("personal");
  });
});
