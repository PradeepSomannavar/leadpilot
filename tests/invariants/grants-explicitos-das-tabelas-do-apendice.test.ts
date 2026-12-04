import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { countAs, lastLine, sql, writeCountAs } from "./gov-helpers";

const container = process.env.TEST_DB_CONTAINER;
const moldOneApplication = process.env.TEST_DB_TEMPLATE_UMA_APLICACAO;
if (!container || !moldOneApplication) {
  throw new Error(
    "TEST_DB_CONTAINER/TEST_DB_TEMPLATE_UMA_APLICACAO ausentes — rode via `pnpm test:db` (scripts/test-db.sh).",
  );
}

const ROOT = process.cwd();
const DIR_MIGRATIONS = join(ROOT, "supabase", "migrations");
const SQL_OF_BASELINE = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");
const FILE = readdirSync(DIR_MIGRATIONS).find((name) =>
  /^\d{14}_9037_[a-z0-9_]+\.sql$/.test(name),
);
if (FILE === undefined) {
  throw new Error(
    "migration 9037 não encontrada em supabase/migrations/ — renumerada ou removida da cadeia.",
  );
}
const SQL_OF_MIGRATION = readFileSync(join(DIR_MIGRATIONS, FILE), "utf8");

const DML = ["SELECT", "INSERT", "UPDATE", "DELETE"] as const;
const READS_E_CREATES = ["SELECT", "INSERT"] as const;
const ONLY_READS = ["SELECT"] as const;
const NOTHING = [] as const;


const MAP: Record<string, readonly string[]> = {
  account_plans: DML,
  ai_purpose_bindings: DML,
  attendant_availability: DML,
  automation_rules: DML,
  calendar_appointments: DML,
  calendar_availability_exceptions: DML,
  calendar_event_types: DML,
  contact_field_proposals: DML,
  crm_lead_attachments: DML,
  crm_lead_reactivations: DML,
  crm_lead_risk_states: DML,
  crm_lead_scores: DML,
  demanda_conversas: DML,
  demandas: DML,
  external_db_connections: DML,
  financial_accounts: DML,
  financial_entries: DML,
  lead_field_proposals: DML,
  meta_templates: DML,
  org_guardrail_layers: DML,
  org_voice_calls: DML,
  payment_methods: DML,
  phone_numbers: DML,
  recurring_entries: DML,
  voice_calls: DML,
  voip_trunk_settings: DML,
  webhook_sources: DML,
  automation_rule_runs: DML,
  calendar_locations: READS_E_CREATES,
  calendar_connection_calendars: ONLY_READS,
  calendar_connections: ONLY_READS,
  calendar_resources: ONLY_READS,
  calendar_service_blocks: ONLY_READS,
  calendar_service_calendar_sources: ONLY_READS,
  calendar_service_occurrence_resources: ONLY_READS,
  calendar_service_occurrences: ONLY_READS,
  calendar_service_professionals: ONLY_READS,
  calendar_service_resources: ONLY_READS,
  calendar_service_schedule: ONLY_READS,
  channel_session_groups: ONLY_READS,
  conversation_assignment_events: ONLY_READS,
  webhook_lead_captures: ONLY_READS,
  calendar_oauth_nonces: NOTHING,
  crm_proposal_counters: NOTHING,
  mfa_trusted_devices: NOTHING,
  modulos_instalados: NOTHING,
  system_update_runs: NOTHING,
  system_version: NOTHING,
};
const TABLES = Object.keys(MAP).sort();


const EXCEPTIONS: Record<string, string> = {
  modulo_secoes_lgpd: "fechada a todos os papéis, inclusive service_role (ADR-0002 D8)",
  honorarios_contratos: "módulo opcional: nasce dentro de fn_honorarios_provisionar()",
  honorarios_parcelas: "módulo opcional: nasce dentro de fn_honorarios_provisionar()",
  sales: "módulo opcional: nasce dentro da provisionadora de vendas",
  sale_items: "módulo opcional: nasce dentro da provisionadora de vendas",
  commission_rules: "módulo opcional: nasce dentro da provisionadora de vendas",
  commissions: "módulo opcional: nasce dentro da provisionadora de vendas",
  loyalty_ledger: "módulo opcional: nasce dentro da provisionadora de vendas",
};

const EXCESS_DECLARED: Record<string, string> = {
  automation_rule_runs:
    "webhooks-rls.test.ts mede a recusa de escrita pela RLS, não pelo privilégio",
};




function withoutComment(text: string): string {
  return text
    .split("\n")
    .filter((row) => !row.trimStart().startsWith("--"))
    .join("\n");
}


function appendixOfBaseline(): string {
  // sonda-do-baseline: primeira-de-proposito — the dump/appendix boundary IS the first mark; it measures file order, not definition.
  const from = SQL_OF_BASELINE.search(/^-- ---- /m);
  if (from === -1)
    throw new Error("apêndice do baseline não encontrado ('-- ---- ' abrindo o complemento).");
  return SQL_OF_BASELINE.slice(from);
}


function tablesOfAppendixWithoutGrantOwn(): string[] {
  const appendix = withoutComment(appendixOfBaseline());
  const created = [
    ...new Set(
      [
        ...appendix.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?public\.([a-z0-9_]+)/gi),
      ].map((m) => (m[1] as string).toLowerCase()),
    ),
  ];
  return created
    .filter(
      (t) =>
        !new RegExp(
          `grant\\s+[^;]*\\bon\\s+(?:table\\s+)?(?:[^;]*,\\s*)?public\\.${t}\\b`,
          "i",
        ).test(appendix),
    )
    .sort();
}


function blockOfAppendix(): string {
  const label = "-- ---- grants explícitos das tabelas do apêndice (migration 9037) ----";
  const start = SQL_OF_BASELINE.indexOf(label);
  if (start === -1) throw new Error(`bloco da 9037 não encontrado no baseline ('${label}').`);
  const end = SQL_OF_BASELINE.indexOf("\n-- ---- ", start + label.length);
  if (end === -1) throw new Error("nenhum bloco depois do da 9037 no baseline.");
  return SQL_OF_BASELINE.slice(start, end);
}



const DATABASEONEAPLICACAO = "inv_grants_9037_uma_aplicacao";

function psql(db: string, script: string): string {
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      container as string,
      "psql",
      "-U",
      "postgres",
      "-d",
      db,
      "-v",
      "ON_ERROR_STOP=1",
      "-qtA",
      "-f",
      "-",
    ],
    { input: script, encoding: "utf8" },
  ).trim();
}

const LIST_SQL = TABLES.map((t) => `'${t}'`).join(",");


function aclMeasured(db: string): string[] {
  const out = psql(
    db,
    `select c.relname || '|' || r.rolname || '|' || a.privilege_type
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
       cross join lateral aclexplode(c.relacl) a
       join pg_roles r on r.oid = a.grantee
      where c.relname in (${LIST_SQL})
        and r.rolname in ('anon', 'authenticated', 'service_role')
      order by 1;`,
  );
  return out === "" ? [] : out.split("\n");
}

function aclExpected(): string[] {
  const rows: string[] = [];
  for (const t of TABLES) {
    for (const p of MAP[t] as readonly string[]) rows.push(`${t}|authenticated|${p}`);
    for (const p of DML) rows.push(`${t}|service_role|${p}`);
  }
  return rows.sort();
}

function columnsWithAcl(db: string): string {
  return psql(
    db,
    `select count(*) from pg_attribute at
       join pg_class c on c.oid = at.attrelid
       join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
      where c.relname in (${LIST_SQL}) and at.attacl is not null;`,
  );
}


function simulatesCut(): void {
  sql(
    TABLES.map(
      (t) => `revoke all on table public.${t} from anon, authenticated, service_role;`,
    ).join("\n"),
  );
}

function alcancaveis(role: string): string[] {
  const out = sql(
    `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
      where c.relname in (${LIST_SQL}) and has_table_privilege('${role}', c.oid, 'select') order by 1;`,
  );
  return out === "" ? [] : out.split("\n");
}

beforeAll(() => {
  psql(
    "template1",
    `drop database if exists ${DATABASEONEAPLICACAO} with (force);\ncreate database ${DATABASEONEAPLICACAO} template ${moldOneApplication};\n`,
  );
});

afterAll(() => {
  psql("template1", `drop database if exists ${DATABASEONEAPLICACAO} with (force);\n`);
});

describe("explicit grants from appendix tables (9037)", () => {
  it("the ruler leaves the baseline: every table in the appendix has its own grant or is a declared exception", () => {
    const withoutGrant = tablesOfAppendixWithoutGrantOwn();
    const notDeclared = withoutGrant.filter((t) => !(t in EXCEPTIONS));
    expect(
      notDeclared,
      "tabela criada no apêndice do baseline sem `grant … on public.<tabela>` próprio. Depois de 30/10/2026 " +
        "ela nasce inalcançável pela Data API na Supabase da nuvem: escreva o grant do tamanho do uso " +
        "(authenticated só com os comandos que a RLS pressupõe, service_role com o que o servidor faz, anon " +
        "só com policy pública), ou declare a exceção em EXCECOES com o porquê.",
    ).toEqual([]);

    expect(
      Object.keys(EXCEPTIONS).sort(),
      "exceção declarada que já tem grant próprio — tire-a de EXCECOES.",
    ).toEqual(withoutGrant);

    expect(TABLES.filter((t) => t in EXCEPTIONS)).toEqual([]);
    expect(
      Number(
        sql(`select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity and c.relname in (${LIST_SQL});`),
      ),
    ).toBe(TABLES.length);
  });

  it("installation (baseline applied ONCE): the ACL is exactly that of the map", () => {
    const aplicacoes = psql(
      DATABASEONEAPLICACAO,
      "select count(*) from test_db.aplicacoes_do_baseline;",
    );
    expect(
      aplicacoes,
      "o banco medido não é o de uma aplicação do baseline — o teste mediria a atualização.",
    ).toBe("1");
    expect(aclMeasured(DATABASEONEAPLICACAO)).toEqual(aclExpected());
    expect(columnsWithAcl(DATABASEONEAPLICACAO)).toBe("0");
  });

  it("update (baseline applied TWICE): the ACL is exactly that of the map", () => {
    expect(sql("select count(*) from test_db.aplicacoes_do_baseline;")).toBe("2");
    expect(aclMeasured("postgres")).toEqual(aclExpected());
    expect(columnsWithAcl("postgres")).toBe("0");
  });

  it("negative control: after the cut, without the block, authenticated and service_role achieve nothing", () => {
    simulatesCut();
    expect(
      alcancaveis("authenticated"),
      "o corte simulado não morde — o resto do arquivo não provaria nada.",
    ).toEqual([]);
    expect(alcancaveis("service_role")).toEqual([]);
    expect(aclMeasured("postgres")).toEqual([]);
  });

  it("⭐ the migration FILE returns, after cutting, exactly the map — and reapplied too", () => {
    simulatesCut();
    sql(SQL_OF_MIGRATION);
    expect(aclMeasured("postgres")).toEqual(aclExpected());
    sql(SQL_OF_MIGRATION);
    expect(aclMeasured("postgres")).toEqual(aclExpected());
  });

  it("⭐ the appendix BLOCK (extracted from the baseline) returns, after cutting, exactly the map", () => {
    simulatesCut();
    sql(blockOfAppendix());
    expect(aclMeasured("postgres")).toEqual(aclExpected());
    sql(blockOfAppendix());
    expect(aclMeasured("postgres")).toEqual(aclExpected());
  });

  it("anon is denied in behavior: select as anon receives permission denied", () => {
    simulatesCut();
    sql(blockOfAppendix());
    const negadas = sql(`
      do $p$
      declare t text; n int := 0;
      begin
        set local role anon;
        foreach t in array array[${LIST_SQL}] loop
          begin
            execute format('select 1 from public.%I limit 1', t);
          exception when insufficient_privilege then n := n + 1;
          end;
        end loop;
        reset role;
        create temp table if not exists _negadas_9037 (n int);
        delete from _negadas_9037;
        insert into _negadas_9037 values (n);
      end $p$;
      select n from _negadas_9037;
    `);
    expect(lastLine(negadas)).toBe(String(TABLES.length));
  });

  it("authenticated never receives commands that the table's RLS does not presuppose (permissive policy)", () => {
    const out = sql(`
      select p.tablename || '|' || p.cmd from pg_policies p
       where p.schemaname = 'public' and p.tablename in (${LIST_SQL}) and p.permissive = 'PERMISSIVE'
         and p.roles && array['public', 'authenticated']::name[];`);
    const cobertos = new Set<string>();
    for (const row of out === "" ? [] : out.split("\n")) {
      const [t, cmd] = row.split("|") as [string, string];
      for (const c of cmd === "ALL" ? DML : [cmd]) cobertos.add(`${t}|${c}`);
    }
    const withoutPolicy = TABLES.flatMap((t) =>
      (MAP[t] as readonly string[]).map((p) => `${t}|${p}`),
    ).filter((x) => !cobertos.has(x) && !((x.split("|")[0] as string) in EXCESS_DECLARED));
    expect(
      withoutPolicy,
      "privilégio de authenticated sem policy permissiva que o use — está maior que o uso.",
    ).toEqual([]);
  });

  describe("isolation between two organizations, in the post-cut world", () => {
    const ORG = "9037aaaa-0000-4000-8000-000000000001";
    const ORG_B = "9037bbbb-0000-4000-8000-000000000001";
    const MANAGER = "9037aaaa-1111-4000-8000-000000000001";
    const MANAGER_B = "9037bbbb-1111-4000-8000-000000000001";
    const ACCOUNT = "9037aaaa-2222-4000-8000-000000000001";
    const ACCOUNT_B = "9037bbbb-2222-4000-8000-000000000001";

    beforeAll(() => {
      simulatesCut();
      sql(SQL_OF_MIGRATION);
      sql(`
        insert into auth.users (id, email) values
          ('${MANAGER}', 'grants-9037-a@invariant.test'), ('${MANAGER_B}', 'grants-9037-b@invariant.test')
          on conflict do nothing;
        insert into public.organizations (id, slug, legal_name, display_name) values
          ('${ORG}', 'grants-9037-a', 'Org A 9037', 'Org A'), ('${ORG_B}', 'grants-9037-b', 'Org B 9037', 'Org B')
          on conflict do nothing;
        insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
          ('${MANAGER}', '${ORG}', 'manager', now()), ('${MANAGER_B}', '${ORG_B}', 'manager', now())
          on conflict do nothing;
        insert into public.financial_accounts (id, organization_id, name) values
          ('${ACCOUNT}', '${ORG}', 'Caixa A'), ('${ACCOUNT_B}', '${ORG_B}', 'Caixa B')
          on conflict do nothing;
      `);
    });

    it("each manager only reads their own organization's account", () => {
      expect(countAs(MANAGER, "select count(*) from public.financial_accounts;")).toBe(1);
      expect(
        countAs(
          MANAGER,
          `select count(*) from public.financial_accounts where id = '${ACCOUNT_B}';`,
        ),
      ).toBe(0);
      expect(
        countAs(
          MANAGER_B,
          `select count(*) from public.financial_accounts where id = '${ACCOUNT}';`,
        ),
      ).toBe(0);
    });

    it("each manager creates and changes in his own organization, and does not reach the other", () => {
      expect(
        writeCountAs(
          MANAGER,
          `insert into public.financial_accounts (organization_id, name) values ('${ORG}', 'Banco A')`,
        ),
      ).toBe(1);
      expect(
        writeCountAs(
          MANAGER,
          `insert into public.financial_accounts (organization_id, name) values ('${ORG_B}', 'Intrusa')`,
        ),
      ).toBe(0);
      expect(
        writeCountAs(
          MANAGER,
          `update public.financial_accounts set name = 'X' where id = '${ACCOUNT_B}'`,
        ),
      ).toBe(0);
      expect(
        writeCountAs(
          MANAGER_B,
          `update public.financial_accounts set name = 'Caixa B2' where id = '${ACCOUNT_B}'`,
        ),
      ).toBe(1);
      expect(
        sql(`select count(*) from public.financial_accounts where organization_id = '${ORG_B}';`),
      ).toBe("1");
    });
  });
});
