import { type Context, assertNoError } from "../semear-demonstracao";

const id = (block: number, n: number) => `be7f0${block}00-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ACCOUNT = { caixa: id(1, 1), banco: id(1, 2) };

const CREATED_IN_LESSONS = {
  financial_accounts: "Conta da maquininha",
  payment_methods: "Cartão de débito",
  account_plans: "Material de escritório",
  recurring_entries: "Honorários do contador",
} as const;

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;

  for (const table of ["recurring_entries", "payment_methods", "account_plans", "financial_accounts"] as const) {
    assertNoError(
      await db.from(table).delete().eq("organization_id", org).eq("name", CREATED_IN_LESSONS[table]),
      `limpar ${table}`,
    );
  }

  assertNoError(await db.from("financial_accounts").upsert([
    { id: ACCOUNT.caixa, organization_id: org, name: "Caixa da recepção", kind: "cash", opening_balance_cents: 0, currency: "BRL", is_active: true },
    { id: ACCOUNT.banco, organization_id: org, name: "Conta corrente da clínica", kind: "bank", opening_balance_cents: 0, currency: "BRL", is_active: true },
  ], { onConflict: "id" }), "contas");

  assertNoError(await db.from("payment_methods").upsert([
    { id: id(2, 1), organization_id: org, name: "Pix", account_id: ACCOUNT.banco, is_active: true },
    { id: id(2, 2), organization_id: org, name: "Money", account_id: ACCOUNT.caixa, is_active: true },
    { id: id(2, 3), organization_id: org, name: "Cartão de crédito", account_id: null, is_active: true },
  ], { onConflict: "id" }), "formas de pagamento");

  assertNoError(await db.from("account_plans").upsert([
    { id: id(3, 1), organization_id: org, name: "Consultas e sessões", direction: "in", is_active: true },
    { id: id(3, 2), organization_id: org, name: "Convênios", direction: "in", is_active: true },
    { id: id(3, 3), organization_id: org, name: "Rent", direction: "out", is_active: true },
    { id: id(3, 4), organization_id: org, name: "Material de consumo", direction: "out", is_active: true },
  ], { onConflict: "id" }), "planos de contas");

  assertNoError(await db.from("recurring_entries").upsert([
    {
      id: id(4, 1), organization_id: org, name: "Aluguel da sala", account_id: ACCOUNT.banco, account_plan_id: id(3, 3),
      direction: "out", amount_cents: 320_000, currency: "BRL", day_of_month: 5, is_active: true, created_by_user_id: person.helena,
    },
    {
      id: id(4, 2), organization_id: org, name: "Internet e telefone", account_id: ACCOUNT.banco, account_plan_id: null,
      direction: "out", amount_cents: 18_990, currency: "BRL", day_of_month: 10, is_active: true, created_by_user_id: person.helena,
    },
  ], { onConflict: "id" }), "lançamentos de todo mês");
}
