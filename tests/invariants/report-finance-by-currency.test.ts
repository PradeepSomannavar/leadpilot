import { beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "f1f1f1f1-0000-4000-8000-000000000001";
const ORG_B = "f1f1f1f1-0000-4000-8000-000000000002";

const USER_MULTI = "f1f1f1f1-1111-4000-8000-000000000001";

const ACCOUNT = "f1f1f1f1-2222-4000-8000-000000000001";
const ACCOUNT_B = "f1f1f1f1-2222-4000-8000-000000000002";
const PIX = "f1f1f1f1-3333-4000-8000-000000000001";
const CARD = "f1f1f1f1-3333-4000-8000-000000000002";
const SHAPE_B = "f1f1f1f1-3333-4000-8000-000000000003";
const CONTACT = "f1f1f1f1-4444-4000-8000-000000000001";

const SALE_BRL_1 = "f1f1f1f1-5555-4000-8000-000000000001";
const SALE_BRL_2 = "f1f1f1f1-5555-4000-8000-000000000002";
const SALE_EUR = "f1f1f1f1-5555-4000-8000-000000000003";
const SALE_B = "f1f1f1f1-5555-4000-8000-000000000004";
const ITEM_BRL_1 = "f1f1f1f1-6666-4000-8000-000000000001";
const ITEM_BRL_2 = "f1f1f1f1-6666-4000-8000-000000000002";
const ITEM_EUR = "f1f1f1f1-6666-4000-8000-000000000003";


const JANEIRO = ["2026-01-01", "2026-01-31"] as const;
const ONLY_REAL = ["2026-01-01", "2026-01-15"] as const;
const WITHOUT_MOVEMENT = ["2025-01-01", "2025-01-31"] as const;

type Row = Record<string, unknown>;
type Totals = {
  entradas_cents: number;
  saidas_cents: number;
  saldo_cents: number;
  comandas_finalizadas: number;
  comandas_estornadas: number;
  faturado_cents: number;
  ticket_medio_cents: number;
  por_forma: Row[];
  por_profissional: Row[];
  por_servico: Row[];
  por_cliente: Row[];
};
type Report = Totals & { de: string; ate: string; por_moeda?: Record<string, Totals> };


function report(org: string, [ofValue, until]: readonly [string, string]): Report {
  const out = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${USER_MULTI}"}', false);
    select public.fn_relatorio_financeiro('${org}'::uuid, '${ofValue}'::date, '${until}'::date)::text;
  `);
  return JSON.parse(lastLine(out)) as Report;
}

beforeAll(() => {
  sql("select public.fn_financeiro_provisionar();");
  sql(`
    insert into auth.users (id, email) values
      ('${USER_MULTI}', 'rel-fin-moeda-multi@invariant.test')
      on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'rel-fin-moeda-a', 'Relatorio Financeiro Moeda A', 'Rel Fin A'),
      ('${ORG_B}', 'rel-fin-moeda-b', 'Relatorio Financeiro Moeda B', 'Rel Fin B')
      on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${USER_MULTI}', '${ORG}', 'manager', now()),
      ('${USER_MULTI}', '${ORG_B}', 'manager', now())
      on conflict do nothing;

    insert into public.financial_accounts (id, organization_id, name) values
      ('${ACCOUNT}', '${ORG}', 'Caixa invariante A'),
      ('${ACCOUNT_B}', '${ORG_B}', 'Caixa invariante B')
      on conflict (id) do nothing;

    insert into public.payment_methods (id, organization_id, name) values
      ('${PIX}', '${ORG}', 'Pix'),
      ('${CARD}', '${ORG}', 'Cartão'),
      ('${SHAPE_B}', '${ORG_B}', 'Dinheiro')
      on conflict (id) do nothing;

    insert into public.contacts (id, organization_id, name) values
      ('${CONTACT}', '${ORG}', 'Cliente invariante')
      on conflict (id) do nothing;

    -- Inseridas DIRETO, e não por fn_finalizar_comanda: o que se mede aqui é a
    -- conta do relatório, e passar pela função amarraria a semente a ela. A
    -- segunda comanda em real está estornada, para o contador por moeda ter o
    -- que contar.
    insert into public.sales
      (id, organization_id, number, contact_id, payment_method_id, status,
       total_cents, currency, finalized_at, reversed_at) values
      ('${SALE_BRL_1}', '${ORG}', 1, '${CONTACT}', '${PIX}',    'finalized', 10000, 'BRL', '2026-01-10 12:00Z', null),
      ('${SALE_BRL_2}', '${ORG}', 2, '${CONTACT}', '${PIX}',    'finalized',  5000, 'BRL', '2026-01-11 12:00Z', '2026-01-12 12:00Z'),
      ('${SALE_EUR}',   '${ORG}', 3, '${CONTACT}', '${CARD}', 'finalized', 20000, 'EUR', '2026-01-20 12:00Z', null),
      ('${SALE_B}',     '${ORG_B}', 1, null,           '${SHAPE_B}',  'finalized', 99999, 'EUR', '2026-01-20 12:00Z', null)
      on conflict (id) do nothing;

    -- O MESMO serviço nas duas moedas: é o caso em que a lista do topo junta
    -- real com euro numa linha só.
    insert into public.sale_items
      (id, organization_id, sale_id, description, attendant_user_id,
       unit_price_cents, total_cents, commission_percent) values
      ('${ITEM_BRL_1}', '${ORG}', '${SALE_BRL_1}', 'Corte', '${USER_MULTI}', 10000, 10000, 10),
      ('${ITEM_BRL_2}', '${ORG}', '${SALE_BRL_2}', 'Corte', '${USER_MULTI}',  5000,  5000, 10),
      ('${ITEM_EUR}',   '${ORG}', '${SALE_EUR}',   'Corte', '${USER_MULTI}', 20000, 20000, 10)
      on conflict (id) do nothing;

    insert into public.commissions
      (id, organization_id, sale_item_id, attendant_user_id, percent, amount_cents) values
      ('f1f1f1f1-7777-4000-8000-000000000001', '${ORG}', '${ITEM_BRL_1}', '${USER_MULTI}', 10, 1000),
      ('f1f1f1f1-7777-4000-8000-000000000002', '${ORG}', '${ITEM_BRL_2}', '${USER_MULTI}', 10,  500),
      ('f1f1f1f1-7777-4000-8000-000000000003', '${ORG}', '${ITEM_EUR}',   '${USER_MULTI}', 10, 2000)
      on conflict (id) do nothing;

    insert into public.financial_entries
      (id, organization_id, account_id, direction, amount_cents, currency,
       entry_date, status, paid_at, origin) values
      ('f1f1f1f1-8888-4000-8000-000000000001', '${ORG}', '${ACCOUNT}', 'in',  15000, 'BRL', '2026-01-11', 'paid', now(), 'manual'),
      ('f1f1f1f1-8888-4000-8000-000000000002', '${ORG}', '${ACCOUNT}', 'out',  3000, 'BRL', '2026-01-12', 'paid', now(), 'manual'),
      ('f1f1f1f1-8888-4000-8000-000000000003', '${ORG}', '${ACCOUNT}', 'in',  20000, 'EUR', '2026-01-20', 'paid', now(), 'manual'),
      ('f1f1f1f1-8888-4000-8000-000000000004', '${ORG_B}', '${ACCOUNT_B}', 'in',  99999, 'EUR', '2026-01-20', 'paid', now(), 'manual')
      on conflict (id) do nothing;
  `);
});

describe("financial reporting — the role", () => {
  it("continues SECURITY INVOKER (the scope is RLS, not a parallel check)", () => {
    const row = sql(`
      select p.prosecdef
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'fn_relatorio_financeiro';
    `);
    expect(row).toBe("f");
  });

  it("is not reachable by anon key, and is reachable by anyone who has a session", () => {
    const signature = "public.fn_relatorio_financeiro(uuid,date,date)";
    expect(sql(`select has_function_privilege('anon', '${signature}', 'EXECUTE');`)).toBe("f");
    expect(sql(`select has_function_privilege('authenticated', '${signature}', 'EXECUTE');`)).toBe(
      "t",
    );
  });
});

describe("financial report — every coin in your block", () => {
  it("each currency has its totals, just with its lines", () => {
    const { por_moeda: by_moeda } = report(ORG, JANEIRO);
    expect(Object.keys(by_moeda ?? {}).sort()).toEqual(["BRL", "EUR"]);

    expect(by_moeda?.BRL).toMatchObject({
      entradas_cents: 15000,
      saidas_cents: 3000,
      saldo_cents: 12000,
      comandas_finalizadas: 2,
      comandas_estornadas: 1,
      faturado_cents: 15000,
    });
    expect(by_moeda?.EUR).toMatchObject({
      entradas_cents: 20000,
      saidas_cents: 0,
      saldo_cents: 20000,
      comandas_finalizadas: 1,
      comandas_estornadas: 0,
      faturado_cents: 20000,
    });
  });

  it("the average ticket is for each currency, and the top one follows the account from before", () => {
    const r = report(ORG, JANEIRO);
    expect(Number(r.por_moeda?.BRL?.ticket_medio_cents)).toBe(7500);
    expect(Number(r.por_moeda?.EUR?.ticket_medio_cents)).toBe(20000);
    expect(Number(r.ticket_medio_cents)).toBeCloseTo(35000 / 3, 6);
  });

  it("the lists also separate: form, service, client and commission", () => {
    const { por_moeda: by_moeda } = report(ORG, JANEIRO);

    expect(by_moeda?.BRL?.por_forma).toEqual([{ nome: "Pix", quantidade: 2, total_cents: 15000 }]);
    expect(by_moeda?.EUR?.por_forma).toEqual([
      { nome: "Cartão", quantidade: 1, total_cents: 20000 },
    ]);

    expect(by_moeda?.BRL?.por_servico).toEqual([
      { nome: "Corte", quantidade: 2, total_cents: 15000 },
    ]);
    expect(by_moeda?.EUR?.por_servico).toEqual([
      { nome: "Corte", quantidade: 1, total_cents: 20000 },
    ]);

    expect(by_moeda?.BRL?.por_cliente).toEqual([
      { contact_id: CONTACT, comandas: 2, total_cents: 15000 },
    ]);
    expect(by_moeda?.EUR?.por_cliente).toEqual([
      { contact_id: CONTACT, comandas: 1, total_cents: 20000 },
    ]);

    expect(by_moeda?.BRL?.por_profissional).toEqual([
      { attendant_user_id: USER_MULTI, itens: 2, comissao_cents: 1500 },
    ]);
    expect(by_moeda?.EUR?.por_profissional).toEqual([
      { attendant_user_id: USER_MULTI, itens: 1, comissao_cents: 2000 },
    ]);
  });

  it("the top fields remain those of 0356 — the sum of all currencies (contract)", () => {
    const r = report(ORG, JANEIRO);
    expect(r).toMatchObject({
      de: JANEIRO[0],
      ate: JANEIRO[1],
      entradas_cents: 35000,
      saidas_cents: 3000,
      saldo_cents: 32000,
      comandas_finalizadas: 3,
      comandas_estornadas: 1,
      faturado_cents: 35000,
    });
    expect(r.por_servico).toEqual([{ nome: "Corte", quantidade: 3, total_cents: 35000 }]);
    expect(r.por_cliente).toEqual([{ contact_id: CONTACT, comandas: 3, total_cents: 35000 }]);
    expect(r.por_profissional).toEqual([
      { attendant_user_id: USER_MULTI, itens: 3, comissao_cents: 3500 },
    ]);
    expect(r.por_forma).toEqual([
      { nome: "Cartão", quantidade: 1, total_cents: 20000 },
      { nome: "Pix", quantidade: 2, total_cents: 15000 },
    ]);
  });

  it("with a coin only in the period, its block is equal to the top", () => {
    const { de: ofValueLocal, ate: untilLocal, por_moeda: by_moeda, ...top } = report(ORG, ONLY_REAL);
    expect(Object.keys(by_moeda ?? {})).toEqual(["BRL"]);
    expect(by_moeda?.BRL).toEqual(top);
    expect(top.faturado_cents).toBe(15000);
  });

  it("period without movement returns empty por_coeda and the top is zero", () => {
    const r = report(ORG, WITHOUT_MOVEMENT);
    expect(r.por_moeda).toEqual({});
    expect(r).toMatchObject({ entradas_cents: 0, faturado_cents: 0, comandas_finalizadas: 0 });
  });

  it("the person from BOTH organizations receives the euro of the one they requested, never the sum", () => {
    const a = report(ORG, JANEIRO);
    expect(a.por_moeda?.EUR?.faturado_cents).toBe(20000);
    expect(a.por_moeda?.EUR?.entradas_cents).toBe(20000);

    const b = report(ORG_B, JANEIRO);
    expect(Object.keys(b.por_moeda ?? {})).toEqual(["EUR"]);
    expect(b.por_moeda?.EUR?.faturado_cents).toBe(99999);
  });
});
