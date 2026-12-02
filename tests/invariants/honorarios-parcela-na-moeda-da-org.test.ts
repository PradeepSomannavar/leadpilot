import { beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG_BRL = "b7b7b7b7-0000-4000-8000-000000000001";
const ORG_USD = "b7b7b7b7-0000-4000-8000-000000000002";
const MANAGER = "b7b7b7b7-1111-4000-8000-000000000001";
const ACCOUNT_BRL = "b7b7b7b7-2222-4000-8000-000000000001";
const ACCOUNT_USD = "b7b7b7b7-2222-4000-8000-000000000002";
const CONTRACT_BRL = "b7b7b7b7-3333-4000-8000-000000000001";
const CONTRACT_USD = "b7b7b7b7-3333-4000-8000-000000000002";
const INSTALLMENT_USD = "b7b7b7b7-4444-4000-8000-000000000001";
const PARCELAWITHOUTMOEDA = "b7b7b7b7-4444-4000-8000-000000000002";

const ASGERENTE = `
  set role authenticated;
  select set_config('request.jwt.claims', '{"sub":"${MANAGER}","role":"authenticated"}', false);
`;

function pay(org: string, installment: string, account: string): string {
  return `select public.fn_honorarios_parcela_pagar('${org}'::uuid, '${installment}'::uuid, '${account}'::uuid)::text;`;
}


function moedaOfLaunchOf(installment: string): string | null {
  const row = lastLine(
    sql(`
      select fe.currency
        from public.financial_entries fe
        join public.honorarios_parcelas p on p.financial_entry_id = fe.id
       where p.id = '${installment}';
    `),
  );
  return row === "" ? null : row;
}

beforeAll(() => {
  sql(`
    select public.fn_honorarios_provisionar();

    insert into auth.users (id, email) values
      ('${MANAGER}', 'honorarios-moeda@invariant.test') on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name, currency) values
      ('${ORG_BRL}', 'honorarios-moeda-brl', 'Honorarios Moeda BRL', 'HMB', 'BRL'),
      ('${ORG_USD}', 'honorarios-moeda-usd', 'Honorarios Moeda USD', 'HMU', 'USD')
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${MANAGER}', '${ORG_BRL}', 'manager', now()),
      ('${MANAGER}', '${ORG_USD}', 'manager', now())
      on conflict do nothing;
    insert into public.financial_accounts (id, organization_id, name, currency) values
      ('${ACCOUNT_BRL}', '${ORG_BRL}', 'Caixa BRL', 'BRL'),
      ('${ACCOUNT_USD}', '${ORG_USD}', 'Caixa USD', 'USD')
      on conflict (id) do nothing;
    insert into public.honorarios_contratos (id, organization_id, modelo, valor_fixo_cents) values
      ('${CONTRACT_BRL}', '${ORG_BRL}', 'fixo', 300000),
      ('${CONTRACT_USD}', '${ORG_USD}', 'fixo', 130000)
      on conflict (id) do nothing;
  `);
});

describe("honorarios_parcelas.currency — the column that the installment did not have", () => {
  it("provisioning creates the column, with default 'BRL'", () => {
    const defaultValue = lastLine(
      sql(`
        select column_default
          from information_schema.columns
         where table_schema = 'public'
           and table_name = 'honorarios_parcelas'
           and column_name = 'currency';
      `),
    );
    expect(defaultValue).toContain("BRL");
  });

  it("the installment records the currency that came from the server", () => {
    sql(`
      insert into public.honorarios_parcelas
        (id, organization_id, contrato_id, numero, vencimento, valor_cents, currency)
      values
        ('${INSTALLMENT_USD}', '${ORG_USD}', '${CONTRACT_USD}', 1, '2026-11-10', 130000, 'USD')
        on conflict (id) do nothing;
    `);

    expect(
      lastLine(sql(`select currency from public.honorarios_parcelas where id = '${INSTALLMENT_USD}';`)),
    ).toBe("USD");
  });
});

describe("fn_honorarios_parcela_pagar — the cashier inherits the currency of the installment", () => {
  it("installment in USD posted to cashier in USD, not in BRL", () => {
    const paid = JSON.parse(lastLine(sql(`${ASGERENTE} ${pay(ORG_USD, INSTALLMENT_USD, ACCOUNT_USD)}`)));
    expect(paid).toMatchObject({ id: INSTALLMENT_USD, status: "pago" });

    expect(moedaOfLaunchOf(INSTALLMENT_USD)).toBe("USD");
  });

  it("old installment (without declared currency) defaults to 'BRL' — no silent conversion", () => {
    sql(`
      insert into public.honorarios_parcelas
        (id, organization_id, contrato_id, numero, vencimento, valor_cents)
      values
        ('${PARCELAWITHOUTMOEDA}', '${ORG_BRL}', '${CONTRACT_BRL}', 1, '2026-11-10', 50000)
        on conflict (id) do nothing;
    `);

    JSON.parse(lastLine(sql(`${ASGERENTE} ${pay(ORG_BRL, PARCELAWITHOUTMOEDA, ACCOUNT_BRL)}`)));

    expect(moedaOfLaunchOf(PARCELAWITHOUTMOEDA)).toBe("BRL");
  });
});
