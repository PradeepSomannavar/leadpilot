import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = process.cwd();
const PATH_BASELINE = join(ROOT, "supabase", "baseline.sql");
const DIR_MIGRATIONS = join(ROOT, "supabase", "migrations");
const BASELINE = readFileSync(PATH_BASELINE, "utf8");
const MIGRATIONS = readdirSync(DIR_MIGRATIONS)
  .filter((name) => name.endsWith(".sql"))
  .sort();

const CONTAINER = process.env.TEST_DB_CONTAINER;
if (!CONTAINER) {
  throw new Error(
    "TEST_DB_CONTAINER ausente — esta cerca compara DOIS bancos e roda por `pnpm test:db` " +
      "(scripts/test-db.sh), que sobe o Postgres efêmero. Filtrar direto no vitest não a alcança.",
  );
}

const MIGRATIONSQUENOTRODAM: Record<string, string> = {
  "20260429080000_0014_storage_policies_ai_policy.sql":
    'policy "tenant_read_ai_policy" for table "objects" already exists',
  "20260429100000_0017_storage_policies_lgpd_exports.sql":
    'policy "tenant_read_lgpd_exports" for table "objects" already exists',
  "20260429130000_0021_incidents.sql":
    'trigger "incidents_updated_at" for relation "incidents" already exists',
  "20260805180000_0108_revoke_definer_exposto.sql":
    "function public.rls_auto_enable() does not exist",
  "20260827040000_0190_o_mesmo_state_do_google_valia_duas_vezes.sql":
    'cannot change name of input parameter "p_retencao_dias"',
  "20260831000000_0203_comando_da_conversa.sql":
    "function public.fn_comando_da_conversa(text, uuid, timestamp with time zone, boolean, boolean, timestamp with time zone) is not unique",
  "20260907010000_0225_google_reconciliacao.sql":
    "cannot drop column needs_google_push of table calendar_appointments because other objects depend on it",
  "20260914170000_0243_chamada_de_api_tem_prazo_de_trava.sql":
    'role "authenticator" does not exist',
};

const TABLES_PROVISIONADAS: Record<string, string> = {
  "public.sales": "fn_financeiro_provisionar",
  "public.sale_items": "fn_financeiro_provisionar",
  "public.commissions": "fn_financeiro_provisionar",
  "public.commission_rules": "fn_financeiro_provisionar",
  "public.loyalty_ledger": "fn_financeiro_provisionar",
};

const DATABASEESPELHO = "cerca_espelho";
const DATABASECADEIA = "cerca_cadeia";

const LABEL: Record<string, string> = {
  rel: "relação",
  col: "coluna",
  con: "constraint",
  idx: "índice",
  pol: "policy",
  fn: "função",
  trg: "gatilho",
  type: "tipo",
  acl_rel: "grant em relação",
  acl_fn: "grant em função",
  defacl: "default privileges",
  ext: "extensão",
};

const SNAPSHOT = String.raw`
select 'rel|' || n.nspname || '.' || c.relname || '|' || c.relkind::text
       || '|rls=' || c.relrowsecurity || '|force=' || c.relforcerowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname in ('public','auth','storage') and c.relkind in ('r','v','m','p','S')
 order by 1;

select 'col|' || n.nspname || '.' || c.relname || '.' || a.attname || '|' || format_type(a.atttypid, a.atttypmod)
       || '|notnull=' || a.attnotnull
       || '|default=' || coalesce(regexp_replace(pg_get_expr(d.adbin, d.adrelid), '\s+', ' ', 'g'), '-')
       || '|ident=' || a.attidentity::text || '|gen=' || a.attgenerated::text
  from pg_attribute a
  join pg_class c on c.oid = a.attrelid
  join pg_namespace n on n.oid = c.relnamespace
  left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
 where n.nspname in ('public','auth','storage') and c.relkind in ('r','v','m','p')
   and a.attnum > 0 and not a.attisdropped
 order by 1;

select 'con|' || n.nspname || '.' || c.relname || '|' || k.conname || '|' || k.contype::text || '|'
       || pg_get_constraintdef(k.oid)
  from pg_constraint k
  join pg_class c on c.oid = k.conrelid
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname in ('public','auth','storage')
 order by 1;

select 'idx|' || n.nspname || '.' || t.relname || '|' || i.relname || '|' || pg_get_indexdef(i.oid)
  from pg_index x
  join pg_class i on i.oid = x.indexrelid
  join pg_class t on t.oid = x.indrelid
  join pg_namespace n on n.oid = i.relnamespace
 where n.nspname in ('public','auth','storage')
 order by 1;

select 'pol|' || schemaname || '.' || tablename || '|' || policyname || '|' || cmd || '|'
       || array_to_string(roles, ',')
       || '|using=' || coalesce(regexp_replace(qual, '\s+', ' ', 'g'), '-')
       || '|check=' || coalesce(regexp_replace(with_check, '\s+', ' ', 'g'), '-')
  from pg_policies
 where schemaname in ('public','auth','storage')
 order by 1;

select 'fn|' || n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')'
       || '|kind=' || p.prokind::text || '|secdef=' || p.prosecdef || '|vol=' || p.provolatile::text
       || '|strict=' || p.proisstrict || '|cfg=' || coalesce(array_to_string(p.proconfig, ','), '-')
       || '|acl=' || coalesce(p.proacl::text, '-')
       || '|body=' || md5(regexp_replace(regexp_replace(regexp_replace(p.prosrc, '--[^\n]*', '', 'g'), '\s+', ' ', 'g'),
                                        '\s*([(),])\s*', '\1', 'g'))
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('public','auth','storage')
 order by 1;

select 'trg|' || n.nspname || '.' || c.relname || '|' || t.tgname || '|' || pg_get_triggerdef(t.oid)
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname in ('public','auth','storage') and not t.tgisinternal
 order by 1;

select 'type|' || n.nspname || '.' || t.typname || '|' || t.typtype::text || '|'
       || coalesce((select string_agg(e.enumlabel, ',' order by e.enumsortorder)
                      from pg_enum e where e.enumtypid = t.oid), '-')
  from pg_type t join pg_namespace n on n.oid = t.typnamespace
 where n.nspname in ('public','auth','storage') and t.typtype in ('e','d')
 order by 1;

select 'acl_rel|' || n.nspname || '.' || c.relname || '|' || coalesce(r.rolname, 'PUBLIC') || '|'
       || a.privilege_type
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(c.relacl) a
  left join pg_roles r on r.oid = a.grantee
 where n.nspname in ('public','auth','storage') and c.relkind in ('r','v','m','S')
 order by 1;

select 'acl_fn|' || n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')|'
       || coalesce(r.rolname, 'PUBLIC') || '|' || a.privilege_type
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  cross join lateral aclexplode(p.proacl) a
  left join pg_roles r on r.oid = a.grantee
 where n.nspname in ('public','auth','storage')
 order by 1;

select 'defacl|' || coalesce(n.nspname, '-') || '|' || d.defaclobjtype::text || '|'
       || coalesce(r.rolname, 'PUBLIC') || '|' || a.privilege_type
  from pg_default_acl d
  left join pg_namespace n on n.oid = d.defaclnamespace
  cross join lateral aclexplode(d.defaclacl) a
  left join pg_roles r on r.oid = a.grantee
 order by 1;
`;


function psql(database: string, script: string): string {
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      CONTAINER as string,
      "psql",
      "-U",
      "postgres",
      "-d",
      database,
      "-v",
      "ON_ERROR_STOP=1",
      "-tA",
      "-f",
      "-",
    ],
    { input: script, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  ).trim();
}

function reasonOfError(err: unknown): string {
  const base = err instanceof Error ? err.message : String(err);
  const stderr = (err as { stderr?: unknown }).stderr;
  return `${base}${typeof stderr === "string" ? stderr : ""}`;
}

function preludeOfHarness(): string {
  const rows = readFileSync(join(ROOT, "scripts", "test-db.sh"), "utf8").split("\n");
  const brand = rows.findIndex((row) =>
    row.includes("prelude: stubs mínimos do Supabase"),
  );
  if (brand < 0) {
    throw new Error(
      "não achei o bloco do prelude em scripts/test-db.sh (a linha '==> prelude: stubs mínimos do Supabase') — " +
        "esta cerca aplica os dois caminhos no MESMO prelude do harness e não sabe construí-lo sozinha",
    );
  }
  const start = rows.findIndex(
    (row, i) => i > brand && row.trim() === "psql_install <<'SQL'",
  );
  const end = start < 0 ? -1 : rows.indexOf("SQL", start + 1);
  if (start < 0 || end < 0) {
    throw new Error(
      "o prelude de scripts/test-db.sh não está no heredoc `psql_install <<'SQL' … SQL` esperado — " +
        "atualize esta extração (e rode de novo) em vez de duplicar o prelude aqui",
    );
  }
  return `${rows.slice(start + 1, end).join("\n")}\n`;
}

function createDatabase(database: string): void {
  psql("template1", `drop database if exists ${database} with (force);\ncreate database ${database};\n`);
}

interface Result {
  espelho: string[];
  cadeia: string[];
  falhas: { arquivo: string; motivo: string }[];
}

let result: Result;

beforeAll(() => {
  const prelude = preludeOfHarness();

  createDatabase(DATABASEESPELHO);
  psql(DATABASEESPELHO, prelude);
  psql(DATABASEESPELHO, BASELINE);

  createDatabase(DATABASECADEIA);
  psql(DATABASECADEIA, prelude);
  psql(DATABASECADEIA, BASELINE);

  const failures: { arquivo: string; motivo: string }[] = [];
  for (const file of MIGRATIONS) {
    const body = readFileSync(join(DIR_MIGRATIONS, file), "utf8");
    try {


      psql(DATABASECADEIA, `begin;\n${body}\ncommit;\n`);
    } catch (err) {
      const reason = reasonOfError(err)
        .split("\n")
        .map((row) => row.trim())
        .find((row) => row.includes("ERROR:"));
      failures.push({
        arquivo: file,
        motivo: (reason ?? reasonOfError(err)).replace(/^.*?ERROR:\s*/, "").trim(),
      });
    }
  }

  result = {
    espelho: psql(DATABASEESPELHO, SNAPSHOT).split("\n").map(normalizes),
    cadeia: psql(DATABASECADEIA, SNAPSHOT).split("\n").map(normalizes),
    falhas: failures,
  };
}, 600_000);

afterAll(() => {
  for (const database of [DATABASEESPELHO, DATABASECADEIA]) {
    try {
      psql("template1", `drop database if exists ${database} with (force);\n`);
    } catch {
      // O container inteiro cai no EXIT do harness; falhar aqui esconderia o
      // veredito do teste.
    }
  }
});


function describes(row: string): string {
  const p = row.split("|");
  const family = p[0] ?? "";
  const label = LABEL[family] ?? family;
  if (family === "acl_rel") return `${label} ${p[1]} → ${p[2]}:${p[3]}`;
  if (family === "acl_fn") return `${label} ${p[1]} → ${p[2]}:${p[3]}`;
  if (family === "col") return `${label} ${p[1]} (tipo ${p[2]})`;
  if (family === "fn") return `${label} ${p[1]}`;
  if (family === "ext" || family === "defacl") return `${label} ${p.slice(1).join(":")}`;
  return `${label} ${p[1]}${p[2] ? ` (${p[2]})` : ""}`;
}

function normalizes(row: string): string {
  const withoutSpace = row
    .replace(/\s+/g, " ")
    .replace(/\s*([(),])\s*/g, "$1");
  return withoutSpace.replace(/=\s*ANY\s*\(ARRAY\[([^\]]*)\]\)/g, (all, inside: string) => {
    const items = inside.split(",");


    if (!items.every((item) => /^'[^']*'(?:::"?text"?)?$/.test(item))) return all;
    return `=ANY(ARRAY[${[...items].sort().join(",")}])`;
  });
}

function isOfModuleProvisionado(row: string): boolean {
  const table = tableOfRow(row);
  if (table !== null && table in TABLES_PROVISIONADAS) return true;
  if (!row.startsWith("con|")) return false;
  const definition = row.split("|")[4] ?? "";
  return Object.keys(TABLES_PROVISIONADAS).some((name) =>
    definition.includes(`REFERENCES ${name.split(".")[1]}(`),
  );
}


function tableOfRow(row: string): string | null {
  const p = row.split("|");
  if (!["rel", "col", "con", "idx", "pol", "trg", "acl_rel"].includes(p[0] ?? "")) return null;
  return (p[1] ?? "").split(".").slice(0, 2).join(".");
}

let textsOfMigrations: Map<string, string> | null = null;
function texts(): Map<string, string> {
  textsOfMigrations ??= new Map(
    MIGRATIONS.map((file) => [file, readFileSync(join(DIR_MIGRATIONS, file), "utf8")]),
  );
  return textsOfMigrations;
}


function padraoOfDeclaration(row: string): RegExp | null {
  const p = row.split("|");
  const table = (p[1] ?? "").split(".")[1] ?? "";
  const nameOfField = (p[1] ?? "").split(".")[2] ?? "";
  switch (p[0]) {
    case "col":
      return new RegExp(`add column (if not exists )?${nameOfField}\\b`);
    case "idx":
      return new RegExp(`create (unique )?index (concurrently )?(if not exists )?${p[2]}\\b`);
    case "pol":
      return new RegExp(`create policy ${p[2]}\\b`, "i");
    case "fn":
      return new RegExp(`create (or replace )?function (public\\.)?${(p[1] ?? "").split("(")[0]}\\b`, "i");
    case "con":
      return new RegExp(`(add )?constraint ${p[2]}\\b`, "i");
    case "trg":
      return new RegExp(`create trigger ${p[2]}\\b`, "i");
    case "rel":
      return new RegExp(`create (table|view|materialized view) (if not exists )?${table}\\b`, "i");
    case "acl_rel":
      return new RegExp(`(grant|revoke)[^;]{0,120}\\b${table}\\b`, "i");
    case "acl_fn": {
      const functionValue = (p[1] ?? "").split("(")[0];
      return new RegExp(`(grant|revoke)[^;]{0,120}\\b${functionValue}\\b`, "i");
    }
    default:
      return null;
  }
}

function migrationThatDeclares(row: string): string {
  const defaultValue = padraoOfDeclaration(row);
  const files = [...texts().entries()];
  if (defaultValue !== null) {
    const declarantes = files
      .filter(([, text]) => defaultValue.test(text))
      .map(([file]) => file);
    if (declarantes.length > 0) {
      return `declarado em supabase/migrations/${declarantes[declarantes.length - 1]}`;
    }
  }
  const p = row.split("|");
  const name = ((p[2] ?? p[1] ?? "").split(".").pop() ?? "").split("(")[0] ?? "";
  const citantes = files
    .filter(([, text]) =>
      text
        .split("\n")
        .some((l) => l.includes(name) && !l.trim().startsWith("--") && !l.trim().startsWith("*")),
    )
    .map(([file]) => file);
  return citantes.length > 0
    ? `citado em supabase/migrations/${citantes[citantes.length - 1]}`
    : "nenhuma migration declara esse nome em SQL (veio do próprio baseline)";
}

function formats(list: { linha: string; lado: "cadeia" | "espelho" }[]): string {
  if (list.length === 0) return "";
  const limit = 40;
  const rows = list.slice(0, limit).map(({ linha: row, lado: side }) => {
    const where =
      side === "cadeia"
        ? "está no caminho (baseline + cadeia) e NÃO na instalação"
        : "está na instalação e a cadeia derruba/redefine";
    return `  · ${describes(row)} — ${where}; ${migrationThatDeclares(row)}`;
  });
  const rest = list.length > limit ? `\n  … e mais ${list.length - limit} objeto(s)` : "";
  return (
    `${list.length} objeto(s) divergem entre os dois caminhos de schema ` +
    `(baseline aplicado num banco vazio × baseline + cadeia inteira em ordem):\n` +
    `${rows.join("\n")}${rest}`
  );
}

describe("baseline and migration chain reach the same schema", () => {
  it("the entire chain applies to the installation status, minus the 8 declared", () => {
    const measurements = result.falhas.map((f) => f.arquivo).sort();
    const declared = Object.keys(MIGRATIONSQUENOTRODAM).sort();

    expect(
      measurements.filter((file) => !declared.includes(file)),
      "migration que NÃO aplica e não está declarada em MIGRATIONS_QUE_NAO_RODAM: " +
        "o efeito dela não está sendo medido por esta cerca",
    ).toEqual([]);
    expect(
      declared.filter((file) => !measurements.includes(file)),
      "migration declarada como não-aplicável PASSOU a aplicar: tire-a da lista, senão o efeito dela " +
        "nunca é comparado com o baseline",
    ).toEqual([]);

    for (const { arquivo: file, motivo: reason } of result.falhas) {
      expect(reason, `a migration ${file} falhou por motivo novo`).toContain(
        MIGRATIONSQUENOTRODAM[file] as string,
      );
    }
  });

  it("every table that the chain creates outside of the baseline is a provisioned module", () => {
    const namesOfMirror = new Set(
      result.espelho
        .filter((row) => row.startsWith("rel|"))
        .map((row) => row.split("|")[1] as string),
    );
    const onlyInNcadeia = result.cadeia
      .filter((row) => row.startsWith("rel|"))
      .map((row) => row.split("|")[1] as string)
      .filter((name) => !namesOfMirror.has(name));

    expect(
      [...new Set(onlyInNcadeia)].sort(),
      "tabela que só existe no caminho da cadeia e não é módulo provisionado declarado — " +
        "o self-host que aplica só o baseline fica sem ela",
    ).toEqual(Object.keys(TABLES_PROVISIONADAS).sort());
  });

  it("constraint that points to provisioned table only exists with the module installed", () => {
    const byReferencia = result.cadeia.filter(
      (row) => row.startsWith("con|") && isOfModuleProvisionado(row) &&
        tableOfRow(row) !== null && !(tableOfRow(row) as string in TABLES_PROVISIONADAS),
    );
    expect(
      byReferencia.length,
      "nenhuma constraint de módulo foi medida — se a 0619 mudou de forma, esta guarda está cega",
    ).toBeGreaterThan(0);

    for (const row of byReferencia) {
      const name = row.split("|")[2] as string;
      expect(
        BASELINE.includes(name),
        `${name} é criada pela cadeia e não é citada em nenhum ponto do baseline`,
      ).toBe(true);
      expect(
        result.espelho.some((other) => other.startsWith("con|") && other.split("|")[2] === name),
        `${name} passou a existir na INSTALAÇÃO — a provisionadora virou DDL direto e a exclusão apodreceu`,
      ).toBe(false);
    }
  });

  it("each table declared as provisioned continues to be created only within the provisioner", () => {
    const start = BASELINE.indexOf("create or replace function public.fn_financeiro_provisionar(");
    const nextFunction = BASELINE.indexOf("create or replace function public.", start + 10);
    expect(start, "fn_financeiro_provisionar não existe mais no baseline").toBeGreaterThan(0);
    expect(nextFunction, "não consegui delimitar o corpo da provisionadora").toBeGreaterThan(start);

    for (const [table, provisionadora] of Object.entries(TABLES_PROVISIONADAS)) {
      const position = BASELINE.indexOf(`create table if not exists ${table}`);
      expect(
        position,
        `${table} deixou de existir no baseline — a lista TABELAS_PROVISIONADAS apodreceu`,
      ).toBeGreaterThan(0);
      if (provisionadora !== "fn_financeiro_provisionar") {
        throw new Error(`provisionadora ${provisionadora} não é a medida nesta cerca`);
      }
      expect(
        position > start && position < nextFunction,
        `${table} saiu do corpo de ${provisionadora} e passou a ser criada no corpo do baseline — ` +
          "tire-a da lista de exclusão",
      ).toBe(true);
    }
  });

  it("no objects outside of provisioned tables diverge", () => {


    expect(result.espelho.length).toBeGreaterThan(5000);
    expect(result.cadeia.length).toBeGreaterThan(5000);
    expect(result.espelho.some((row) => row.startsWith("col|public.organizations.id|"))).toBe(
      true,
    );

    const mirror = result.espelho.filter((row) => !isOfModuleProvisionado(row));
    const chain = result.cadeia.filter((row) => !isOfModuleProvisionado(row));

    const setMirror = new Set(mirror);
    const setChain = new Set(chain);

    const onlyInChain = chain
      .filter((row) => !setMirror.has(row))
      .map((row) => ({ linha: row, lado: "cadeia" as const }));
    const onlyInMirror = mirror
      .filter((row) => !setChain.has(row))
      .map((row) => ({ linha: row, lado: "espelho" as const }));

    expect(formats([...onlyInChain, ...onlyInMirror])).toBe("");
  }, 600_000);
});
