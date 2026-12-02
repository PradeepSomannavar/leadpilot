import { beforeAll, describe, expect, it } from "vitest";

import { countAs, seedGov, sql, writeCountAs } from "./gov-helpers";

const ORG = "cccccccc-2115-4000-8000-000000000301";
const FULL = "cccccccc-2115-4000-8000-000000000310";
const READONLY = "cccccccc-2115-4000-8000-000000000311";
const ACCOUNT = "cccccccc-2115-4000-8000-000000000302";

const DYNAMIC = [
  "financial_accounts",
  "payment_methods",
  "account_plans",
  "sales",
  "sale_items",
  "commission_rules",
  "commissions",
  "financial_entries",
  "loyalty_ledger",
] as const;


function expressionLive(table: string, policy: string): string {
  const out = sql(`
    select coalesce(qual, '(sem using)') || ' :: ' || coalesce(with_check, '(sem with check)')
      from pg_policies
     where schemaname = 'public' and tablename = '${table}' and policyname = '${policy}';
  `);
  if (!out) throw new Error(`policy ${policy} não existe em public.${table}`);
  return out;
}

beforeAll(() => {
  sql("select public.fn_financeiro_provisionar();");
  seedGov();
  sql(`
    delete from public.financial_accounts where organization_id = '${ORG}';
    delete from public.organizations where id = '${ORG}';
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'org-2115-din', 'Org 2115 dinâmicas', 'Org 2115 dinâmicas');
    insert into auth.users (id, email) values
      ('${FULL}', 'full-2115-din@invariant.test'),
      ('${READONLY}', 'readonly-2115-din@invariant.test')
    on conflict (id) do nothing;
    delete from public.platform_admins where user_id in ('${FULL}', '${READONLY}');
    insert into public.platform_admins (user_id, granted_by, scope, mfa_required, reason) values
      ('${FULL}', '${FULL}', 'full', false, 'invariante 2115 dinâmicas'),
      ('${READONLY}', '${FULL}', 'support_readonly', false, 'invariante 2115 dinâmicas');
    insert into public.financial_accounts (id, organization_id, name)
      values ('${ACCOUNT}', '${ORG}', 'Conta 2115 dinâmicas');
  `);
});

describe("0533 — support_readonly does not write to the 9 dynamics of 0350/0351", () => {
  it("catalog: _write with _full, _read with pure, without _all", () => {
    const missing: string[] = [];
    for (const table of DYNAMIC) {
      const write = expressionLive(table, `tenant_isolation_${table}_write`);
      if (!write.includes("fn_is_platform_admin_full")) missing.push(`${table}_write: sem _full`);
      if (/fn_is_platform_admin\s*\(/.test(write)) missing.push(`${table}_write: ainda aceita a pura`);
      const reading = expressionLive(table, `tenant_isolation_${table}_read`);
      if (!/fn_is_platform_admin\s*\(/.test(reading)) missing.push(`${table}_read: perdeu a pura`);
      const surplus = sql(
        `select count(*) from pg_policies where schemaname = 'public' and tablename = '${table}' and policyname = 'tenant_isolation_${table}_all';`,
      );
      if (surplus !== "0") missing.push(`${table}: _all ainda existe`);
    }
    expect(missing, "dinâmica de 0350/0351 fora do par da 0533").toEqual([]);
  });

  it("financial_accounts: support_readonly READ; UPDATE 0 as support_readonly; 1 as full", () => {
    expect(countAs(READONLY, `select count(*) from public.financial_accounts where id = '${ACCOUNT}';`)).toBe(1);
    expect(writeCountAs(READONLY, `update public.financial_accounts set name = 'hackeado' where id = '${ACCOUNT}'`)).toBe(0);
    expect(writeCountAs(FULL, `update public.financial_accounts set name = 'escrito pelo full' where id = '${ACCOUNT}'`)).toBe(1);
  });
});
