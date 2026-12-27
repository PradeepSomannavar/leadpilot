import { type Context, assertNoError } from "../seed-demo";

const DAY = 24 * 60 * 60_000;
const plan = (n: number) => `be7c0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PLANS = [
  { id: plan(1), name: "Essencial", price_cents: 19_700, max_seats: 3, max_channels: 1, ai_cap_usd_cents: 2_000 },
  { id: plan(2), name: "Professional", price_cents: 39_700, max_seats: 5, max_channels: 2, ai_cap_usd_cents: 5_000 },
  { id: plan(3), name: "Clínica Completa", price_cents: 69_700, max_seats: 10, max_channels: 3, ai_cap_usd_cents: 15_000 },
];

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;
  assertNoError(
    await db.from("platform_config").upsert(
      { key: "MODULE_BILLING", value: "enabled", is_secret: false, seeded_from_env: false, updated_by: person.helena },
      { onConflict: "key" },
    ),
    "ligar a cobrança",
  );
  assertNoError(await db.from("billing_subscriptions").delete().eq("organization_id", org), "limpar assinatura");
  assertNoError(
    await db.from("billing_plans").upsert(
      PLANS.map((p) => ({
        ...p, currency: "BRL", billing_interval: "month", trial_days: 14, default_at_signup: false, offered_to_customer: true, archived_at: null,
      })),
      { onConflict: "id" },
    ),
    "planos",
  );
  const now = Date.now();
  assertNoError(
    await db.from("billing_subscriptions").insert({
      organization_id: org, plan_id: plan(2), status: "active", provider: "stripe", mode: "production",
      provider_customer_id: "cus_curso_bemviver", provider_subscription_id: "sub_curso_bemviver", live_subscription_count: 1,
      paid_period_started_at: new Date(now - 10 * DAY).toISOString(), next_due_at: new Date(now + 20 * DAY).toISOString(),
      last_provider_read_at: new Date(now).toISOString(),
    }),
    "assinatura",
  );
}
