import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { columnExists, indexExists, seedGov, sql, GOV_ORG } from "./gov-helpers";


const CONTACTPROVA = "dddd2222-2222-4222-8222-222222222222";

const CONTACTPESSOAL = "dddd3333-3333-4333-8333-333333333333";

const ROOT = join(__dirname, "..", "..");

describe("contact type: column, default, CHECK, index (issue 3005, slice 1)", () => {
  it("the column exists", () => {
    expect(columnExists("contacts", "contact_type")).toBe(true);
  });

  it("customer is born — default 'cliente' and NOT NULL", () => {
    const def = sql(
      `select column_default || '|' || is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'contacts' and column_name = 'contact_type';`,
    );
    expect(def).toBe("'cliente'::text|NO");
  });

  it("new contact is born without anyone informing the type", () => {
    seedGov();
    sql(
      `insert into public.contacts (id, organization_id, display_name)
         values ('${CONTACTPROVA}', '${GOV_ORG}', 'Prova tipo de contato')
         on conflict (id) do nothing;`,
    );
    const value = sql(
      `select contact_type from public.contacts where id = '${CONTACTPROVA}';`,
    );
    expect(value).toBe("cliente");
  });

  it("CHECK accepts supplier and refuses a third value", () => {
    const def = sql(
      `select pg_get_constraintdef(oid) from pg_constraint where conname = 'contacts_contact_type_check';`,
    );
    expect(def).toContain("cliente");
    expect(def).toContain("fornecedor");


    sql(
      `update public.contacts set contact_type = 'fornecedor' where id = '${CONTACTPROVA}';`,
    );
    expect(
      sql(`select contact_type from public.contacts where id = '${CONTACTPROVA}';`),
    ).toBe("fornecedor");



    expect(() =>
      sql(
        `update public.contacts set contact_type = 'transportadora' where id = '${CONTACTPROVA}';`,
      ),
    ).toThrow(/contacts_contact_type_check/);
  });

  it("partial index exists, only for suppliers", () => {
    expect(indexExists("idx_contacts_org_fornecedor")).toBe(true);
    const def = sql(
      `select pg_get_indexdef(oid) from pg_class where relname = 'idx_contacts_org_fornecedor';`,
    );
    expect(def).toContain("contact_type");
    expect(def).toContain("fornecedor");
  });
});

describe("supplier CONTINUES receiving message (the type is not veto)", () => {
  it("the supplier contact does not enter the shipping stop predicate", () => {
    seedGov();
    sql(
      `insert into public.contacts (id, organization_id, display_name, contact_type)
         values ('${CONTACTPROVA}', '${GOV_ORG}', 'Prova fornecedor', 'fornecedor')
         on conflict (id) do update set contact_type = 'fornecedor',
           is_blocked = false, is_personal = false, force_human = false, ai_opt_out = false;`,
    );
    const stopped = sql(
      `select (is_blocked or force_human or is_personal or ai_opt_out)::text as stopped
         from public.contacts where organization_id = '${GOV_ORG}' and id = '${CONTACTPROVA}';`,
    );
    expect(stopped).toBe("false");



    sql(
      `insert into public.contacts (id, organization_id, display_name, is_personal)
         values ('${CONTACTPESSOAL}', '${GOV_ORG}', 'Prova pessoal', true)
         on conflict (id) do update set is_personal = true;`,
    );
    const stoppedPersonal = sql(
      `select (is_blocked or force_human or is_personal or ai_opt_out)::text as stopped
         from public.contacts where organization_id = '${GOV_ORG}' and id = '${CONTACTPESSOAL}';`,
    );
    expect(stoppedPersonal).toBe("true");
  });

  it("no send path queries type (source scan)", () => {
    const paths = [
      "lib/agent-engine/guardrails/before-send.ts",
      "app/api/v1/messages/_handler.ts",
      "lib/automation/engine.ts",
      "lib/wacalls/events-bridge.ts",
    ];
    for (const path of paths) {
      const source = readFileSync(join(ROOT, path), "utf8");
      expect(source.includes("contact_type"), `${path} passou a olhar o tipo`).toBe(false);
    }
  });
});
