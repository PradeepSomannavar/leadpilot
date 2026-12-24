import { createCipheriv, randomBytes } from "node:crypto";

import { type Context, requireValue, assertNoError } from "../seed-demo";

const DAY = 24 * 60 * 60_000;
const TIME = 60 * 60_000;
const plan = (n: number) => `be7c0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NEGOTIATED = "c0b40000-0000-4000-8000-0000000000a1";
const org = (n: number) => `c0b40000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NOTICE = "c0b40000-0000-4000-8000-0000000000e1";

const bytea = (b: Buffer) => `\\x${b.toString("hex")}`;
function encrypted(value: string) {
  const key = Buffer.from(process.env.AI_CRED_AES_KEY ?? "", "base64");
  if (key.length !== 32) throw new Error("admin-cobranca: AI_CRED_AES_KEY ausente ou sem 32 bytes (o .env.e2e tem)");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(value, "utf8"), c.final()]);
  return { ciphertext: bytea(ct), iv: bytea(iv), tag: bytea(c.getAuthTag()), last4: value.slice(-4), value: null, is_secret: true };
}

export async function seed(c: Context) {
  const { db, pessoa: person } = c;
  const config = (key: string, row: Record<string, unknown>) => ({
    key, seeded_from_env: false, updated_by: person.helena, updated_at: new Date().toISOString(),
    ciphertext: null, iv: null, tag: null, last4: null, ...row,
  });
  assertNoError(
    await db.from("platform_config").upsert(
      [
        config("MODULE_BILLING", { value: "enabled", is_secret: false }),
        config("BILLING_PROVIDER", { value: "stripe", is_secret: false }),
        config("STRIPE_SECRET_KEY", encrypted("sk_test_51CursoBemViverDemonstracao7Xq2")),
        config("STRIPE_WEBHOOK_SECRET", encrypted("whsec_cursoBemViverDemonstracao")),
      ],
      { onConflict: "key" },
    ),
    "ligar e conectar a cobrança",
  );

  const ids = [1, 2, 3, 4, 5].map(org);
  assertNoError(await db.from("billing_subscriptions").delete().in("organization_id", [...ids, c.org]), "limpar assinaturas");
  assertNoError(await db.from("organizations").delete().in("id", ids), "apagar empresas de exemplo");
  assertNoError(await db.from("webhook_events_log").delete().eq("id", NOTICE), "limpar aviso");

  assertNoError(
    await db.from("billing_plans").upsert(
      [
        { id: plan(1), name: "Essencial", price_cents: 19_700, max_seats: 3, max_channels: 1, ai_cap_usd_cents: 2_000, default_at_signup: true, offered_to_customer: true },
        { id: plan(2), name: "Professional", price_cents: 39_700, max_seats: 5, max_channels: 2, ai_cap_usd_cents: 5_000, default_at_signup: false, offered_to_customer: true },
        { id: plan(3), name: "Clínica Completa", price_cents: 69_700, max_seats: 10, max_channels: 3, ai_cap_usd_cents: 15_000, default_at_signup: false, offered_to_customer: true },
        { id: NEGOTIATED, name: "Rede Parceira (negociado)", price_cents: 149_000, max_seats: 30, max_channels: 6, ai_cap_usd_cents: 30_000, default_at_signup: false, offered_to_customer: false },
      ].map((p) => ({ ...p, currency: "BRL", billing_interval: "month", trial_days: 14, archived_at: null })),
      { onConflict: "id" },
    ),
    "planos",
  );

  const primary = requireValue(await db.from("organizations").select("created_at").eq("id", c.org).single(), "criação da org principal") as { created_at: string };
  const after = (min: number) => new Date(Math.min(new Date(primary.created_at).getTime() + min * 60_000, Date.now() - (10 - min) * 1000)).toISOString();
  const companies: Array<[n: number, slug: string, nome: string, razao: string]> = [
    [1, "curso-odonto-sorriso-leve", "Odonto Sorriso Leve", "Odonto Sorriso Leve Clínica Odontológica Ltda"],
    [2, "curso-fisiovida-reabilitacao", "FisioVida Reabilitação", "FisioVida Fisioterapia e Reabilitação Ltda"],
    [3, "curso-nutribem-consultorio", "NutriBem Consultório", "NutriBem Consultório de Nutrição Ltda"],
    [4, "curso-studio-movimento-pilates", "Studio Movimento Pilates", "Studio Movimento Pilates e Fisioterapia Ltda"],
    [5, "curso-rede-sorrir-odontologia", "Rede Sorrir Odontologia", "Rede Sorrir Odontologia Integrada Ltda"],
  ];
  assertNoError(
    await db.from("organizations").insert(
      companies.map(([n, slug, name, reason]) => ({
        id: org(n), slug, display_name: name, legal_name: reason, status: "active",
        onboarded_at: after(n + 0.5), created_at: after(n), settings: {},
      })),
    ),
    "empresas de exemplo",
  );

  const now = Date.now();
  const at = (ms: number) => new Date(now + ms).toISOString();
  const viaStripe = (n: number) => ({
    provider: "stripe", mode: "test", provider_customer_id: `cus_curso_${n}`, provider_subscription_id: `sub_curso_${n}`, live_subscription_count: 1,
  });
  assertNoError(
    await db.from("billing_subscriptions").insert([
      { organization_id: org(1), plan_id: plan(2), status: "active", ...viaStripe(1),
        paid_period_started_at: at(-12 * DAY), next_due_at: at(18 * DAY), last_provider_read_at: at(-2 * TIME) },
      { organization_id: org(2), plan_id: plan(3), status: "past_due", ...viaStripe(2),
        paid_period_started_at: at(-33 * DAY), next_due_at: at(-3 * DAY), past_due_since: at(-3 * DAY), last_provider_read_at: at(-1 * TIME),
        payment_link: "https://invoice.stripe.com/i/acct_curso/test_fisiovida" },
      { organization_id: org(3), plan_id: plan(1), status: "trial", trial_ends_at: at(9 * DAY), live_subscription_count: 0 },
      { organization_id: org(4), plan_id: plan(1), scheduled_plan_id: plan(2), status: "active", ...viaStripe(4),
        paid_period_started_at: at(-20 * DAY), next_due_at: at(10 * DAY), last_provider_read_at: at(-3 * TIME) },
      { organization_id: org(5), plan_id: NEGOTIATED, status: "active", ...viaStripe(5), live_subscription_count: 2,
        paid_period_started_at: at(-5 * DAY), next_due_at: at(25 * DAY), last_provider_read_at: at(-2 * TIME) },
    ]),
    "assinaturas",
  );

  assertNoError(
    await db.from("webhook_events_log").insert({
      id: NOTICE, provider: "stripe", organization_id: null, raw_body: JSON.stringify({ id: "evt_curso_1", type: "invoice.paid" }),
      valid_signature: true, event_type: "invoice.paid", external_id: "evt_curso_1", status: "processed",
      processed_at: at(-3 * TIME), received_at: at(-3 * TIME),
    }),
    "último aviso da Stripe",
  );
}
