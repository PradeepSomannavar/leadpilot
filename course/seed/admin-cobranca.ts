import { createCipheriv, randomBytes } from "node:crypto";

import { type Context, requireValue, assertNoError } from "../semear-demonstracao";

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
  return { ciphertext: bytea(ct), iv: bytea(iv), tag: bytea(c.getAuthTag()), last4: value.slice(-4), valor: null, eh_segredo: true };
}

export async function seed(c: Context) {
  const { db, pessoa: person } = c;
  const config = (key: string, row: Record<string, unknown>) => ({
    chave: key, semeado_do_env: false, updated_by: person.helena, updated_at: new Date().toISOString(),
    ciphertext: null, iv: null, tag: null, last4: null, ...row,
  });
  assertNoError(
    await db.from("platform_config").upsert(
      [
        config("MODULO_COBRANCA", { valor: "ligado", eh_segredo: false }),
        config("COBRANCA_PROVEDOR", { valor: "stripe", eh_segredo: false }),
        config("STRIPE_SECRET_KEY", encrypted("sk_test_51CursoBemViverDemonstracao7Xq2")),
        config("STRIPE_WEBHOOK_SECRET", encrypted("whsec_cursoBemViverDemonstracao")),
      ],
      { onConflict: "chave" },
    ),
    "ligar e conectar a cobrança",
  );

  const ids = [1, 2, 3, 4, 5].map(org);
  assertNoError(await db.from("cobranca_assinaturas").delete().in("organization_id", [...ids, c.org]), "limpar assinaturas");
  assertNoError(await db.from("organizations").delete().in("id", ids), "apagar empresas de exemplo");
  assertNoError(await db.from("webhook_events_log").delete().eq("id", NOTICE), "limpar aviso");

  assertNoError(
    await db.from("cobranca_planos").upsert(
      [
        { id: plan(1), nome: "Essencial", preco_cents: 19_700, max_assentos: 3, max_canais: 1, teto_ia_usd_cents: 2_000, padrao_no_cadastro: true, oferecido_ao_cliente: true },
        { id: plan(2), nome: "Professional", preco_cents: 39_700, max_assentos: 5, max_canais: 2, teto_ia_usd_cents: 5_000, padrao_no_cadastro: false, oferecido_ao_cliente: true },
        { id: plan(3), nome: "Clínica Completa", preco_cents: 69_700, max_assentos: 10, max_canais: 3, teto_ia_usd_cents: 15_000, padrao_no_cadastro: false, oferecido_ao_cliente: true },
        { id: NEGOTIATED, nome: "Rede Parceira (negociado)", preco_cents: 149_000, max_assentos: 30, max_canais: 6, teto_ia_usd_cents: 30_000, padrao_no_cadastro: false, oferecido_ao_cliente: false },
      ].map((p) => ({ ...p, moeda: "BRL", intervalo: "mes", trial_dias: 14, arquivado_em: null })),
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
    provedor: "stripe", modo: "teste", provedor_cliente_id: `cus_curso_${n}`, provedor_assinatura_id: `sub_curso_${n}`, assinaturas_vivas: 1,
  });
  assertNoError(
    await db.from("cobranca_assinaturas").insert([
      { organization_id: org(1), plano_id: plan(2), estado: "ativa", ...viaStripe(1),
        periodo_pago_desde: at(-12 * DAY), proximo_vencimento: at(18 * DAY), relida_em: at(-2 * TIME) },
      { organization_id: org(2), plano_id: plan(3), estado: "em_atraso", ...viaStripe(2),
        periodo_pago_desde: at(-33 * DAY), proximo_vencimento: at(-3 * DAY), vencida_desde: at(-3 * DAY), relida_em: at(-1 * TIME),
        link_de_pagamento: "https://invoice.stripe.com/i/acct_curso/test_fisiovida" },
      { organization_id: org(3), plano_id: plan(1), estado: "trial", trial_ate: at(9 * DAY), assinaturas_vivas: 0 },
      { organization_id: org(4), plano_id: plan(1), plano_agendado_id: plan(2), estado: "ativa", ...viaStripe(4),
        periodo_pago_desde: at(-20 * DAY), proximo_vencimento: at(10 * DAY), relida_em: at(-3 * TIME) },
      { organization_id: org(5), plano_id: NEGOTIATED, estado: "ativa", ...viaStripe(5), assinaturas_vivas: 2,
        periodo_pago_desde: at(-5 * DAY), proximo_vencimento: at(25 * DAY), relida_em: at(-2 * TIME) },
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
