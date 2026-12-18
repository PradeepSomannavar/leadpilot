// Usage: node tools/english-migration/compose-baseline.mjs <dump directory> <output.sql>
// Use only the disposable, empty installation of the pre-W3 baseline.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { rename } from "./sql-rename.mjs";

const [, , directory, output] = process.argv;
const read = file => readFileSync(join(directory, file), "utf8").replaceAll("\r\n", "\n");
const catalog = JSON.parse(read("catalog2.json"));
const storage = read("full-raw.sql").match(/^CREATE POLICY .* ON storage\.objects [^;]*;/gm);
if (storage?.length !== 9 || catalog.publicationTables.length !== 11) throw Error("Incomplete external objects");
const schema = read("clean-dump-raw.sql")
  .replace(/^\\(?:un)?restrict .*$/gm, "")
  .replace(/^COMMENT ON SCHEMA public .*$/gm, "")
  .replace(/^--\n-- Name: .*\n--\n/gm, "");

// Reapply the actual definitions, including policies, grants and functions.
// Guard only the objects PG15 cannot replace in place.
let sql = rename(schema + "\n" + storage.join("\n"))
  .replace(/^CREATE SCHEMA /gm, "CREATE SCHEMA IF NOT EXISTS ")
  .replace(/^CREATE (FUNCTION|VIEW|TRIGGER) /gm, "CREATE OR REPLACE $1 ")
  .replace(/^CREATE TABLE ([\w.]+) \(/gm, "CREATE TABLE IF NOT EXISTS $1 (")
  .replace(/^CREATE (UNIQUE )?INDEX /gm, "CREATE $1INDEX IF NOT EXISTS ")
  .replace(/^CREATE POLICY ("[^"]+"|\w+) ON ([\w.]+)/gm, "DROP POLICY IF EXISTS $1 ON $2;\n$&")
  .replace(/^ALTER TABLE (?:ONLY )?([\w.]+)\n    ADD CONSTRAINT (\w+) [^;]+;/gm,
    (ddl, table, name) => `DO $constraint$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = '${table}'::regclass AND conname = '${name}') THEN
    ${ddl}
  END IF;
END $constraint$;`)
  .replace(/^ALTER TABLE ([\w.]+) ALTER COLUMN seq ADD GENERATED [^;]*;/gm,
    (ddl, table) => `DO $identity$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = '${table}'::regclass AND attname = 'seq' AND attidentity <> '') THEN
    ${ddl}
  END IF;
END $identity$;`)
  .replace(/^REVOKE ALL ON FUNCTION (.*) FROM PUBLIC;/gm,
    "REVOKE ALL ON FUNCTION $1 FROM PUBLIC, anon, authenticated, service_role;");

// pg_dump assumes pristine default privileges. Supabase grants all three roles
// access at creation; clear those grants on our relations before replaying ACLs.
const relations = [...sql.matchAll(/^CREATE (?:TABLE IF NOT EXISTS|OR REPLACE VIEW) (public\.\w+)/gm)];
if (relations.length !== catalog.tables.length + catalog.views.length) throw Error("Incomplete relations");
const reset = relations.map(([, table]) =>
  `REVOKE ALL ON TABLE ${table} FROM PUBLIC, anon, authenticated, service_role;`).join("\n");
sql = sql.replace(/^GRANT USAGE ON SCHEMA public/m, `-- Remove inherited Supabase grants before restoring final privileges.\n${reset}\n\n$&`);

// Do not copy historical migration audit events or any private key material.
const seeds = read("seed-public.sql.utf8").split(/^-- Data for Name: /m)
  .filter(block => /^(ai_models|ai_pricing|modulo_secoes_lgpd|platform_config|skill_versions|skill_pointers);/.test(block))
  .map(block => block.slice(block.indexOf("INSERT INTO")).trim().replace(/\n--$/, "").trim())
  .join("\n");
const buckets = read("seed-buckets.sql.utf8").match(/^INSERT INTO storage\.buckets .*;$/gm);
if (buckets?.length !== 11 || (seeds.match(/^INSERT INTO /gm) ?? []).length !== 96)
  throw Error("Incomplete seed data");
const data = rename(seeds + "\n" + buckets.join("\n"))
  .replace(/, created_at\) VALUES (.*), '2026-12-18 [^']+'\);/g, ") VALUES $1);")
  .replace(/;\n(?=INSERT INTO )|;$/g, " ON CONFLICT DO NOTHING;\n");
if (data.includes("INSERT INTO public.api_audit_log")) throw Error("Unexpected audit rows");

writeFileSync(output, `-- English schema, PostgreSQL 15. Apply after Supabase setup or the self-host prelude.
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public;
${sql.replace(/\n{3,}/g, "\n\n").trim()}

RESET search_path;
RESET row_security;
RESET check_function_bodies;
INSERT INTO public.system_version (id) VALUES (1) ON CONFLICT DO NOTHING;
${data.trim()}

DO $setup$
DECLARE t text;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;
  FOREACH t IN ARRAY ARRAY['${catalog.publicationTables.join("', '")}'] LOOP
    IF NOT EXISTS (SELECT FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
                   AND schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
  IF to_regrole('authenticator') IS NOT NULL THEN
    ALTER ROLE authenticator SET lock_timeout = '4s';
    ALTER ROLE authenticator SET pgrst.db_pre_request = 'public.fn_pgrst_reject_gateway_replay';
  END IF;
  ALTER ROLE authenticated SET lock_timeout = '4s';
END $setup$;
NOTIFY pgrst, 'reload config';
NOTIFY pgrst, 'reload schema';
`);
