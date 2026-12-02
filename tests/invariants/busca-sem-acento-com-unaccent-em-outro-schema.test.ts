import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const ROOT = process.cwd();
const PRELUDE = readFileSync(join(ROOT, "scripts", "selfhost-prelude.sql"), "utf8");
const BASELINE = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");

const DATABASE = "inv_unaccent_em_extensions";
const ORG = "39180000-0000-4000-8000-0000000099aa";

afterAll(() => {
  sql(`drop database if exists ${DATABASE} with (force);`);
});


function inDatabase(script: string): string {
  return sql([`\\c ${DATABASE}`, "set client_min_messages = warning;", script].join("\n"));
}

function applyBaseline(): void {
  inDatabase(["\\o /dev/null", BASELINE, "\\o"].join("\n"));
}

describe("search without accent with unaccent in another schema", () => {
  it("install and update leave the search working with the extension in `extensions`", () => {
    sql(`drop database if exists ${DATABASE} with (force);\ncreate database ${DATABASE};`);
    inDatabase(
      [
        "\\o /dev/null",
        PRELUDE,
        "create extension if not exists unaccent with schema extensions;",
        "\\o",
      ].join("\n"),
    );

    const schema = () =>
      inDatabase(`select n.nspname from pg_extension e
                 join pg_namespace n on n.oid = e.extnamespace
                where e.extname = 'unaccent';`)
        .split("\n")
        .at(-1);
    expect(schema()).toBe("extensions");

    applyBaseline();
    applyBaseline();


    expect(schema()).toBe("extensions");

    const rows = inDatabase(`
      insert into public.organizations (id, slug, legal_name, display_name)
        values ('${ORG}', 'unaccent-em-extensions', 'x', 'x');
      insert into public.contacts (organization_id, display_name)
        values ('${ORG}', 'Andréia Souza');
      select 'f=' || public.f_unaccent('Andréia');
      select 'achou=' || count(*) from public.contacts
       where organization_id = '${ORG}' and busca_sem_acento ilike '%andreia%';
      select 'indice=' || count(*) from pg_indexes
       where schemaname = 'public' and indexname = 'idx_contacts_busca_sem_acento_trgm';
    `).split("\n");

    expect(rows).toContain("f=Andreia");
    expect(rows).toContain("achou=1");
    expect(rows).toContain("indice=1");
  }, 300_000);
});
