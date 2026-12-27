import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";

import { signOut } from "@/app/actions/auth/signOut";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { requireMfaProof, activeOrganizationWithoutGate, requireAuth } from "@/lib/auth/server";
import { supportEmail } from "@/lib/branding/exit";
import {
  SUBSCRIPTION_SIGNUP_PATH, readSubscriptionSignupIntent, canContinueSubscriptionSignup, firstPaymentPending,
} from "@/lib/billing/contratacao";
import { mapPlanValuesFromDb, mapSubValuesFromDb } from "@/lib/billing/db-columns";
import { installationProvider } from "@/lib/billing/settings";
import { signupSuggestion } from "@/lib/billing/document";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { isModuleEnabled } from "@/lib/installation/modules";
import { logger } from "@/lib/logger";
import { formatCents } from "@/lib/money";
import { isOperating } from "@/lib/organization/operante";
import { createAdminClient } from "@/lib/supabase/admin";
import type { BillingProvider } from "@/lib/billing/vocabulary";
import { ContinuePayment } from "@/components/billing/ContinuePayment";

export const dynamic = "force-dynamic";
export const metadata = { title: "Continue subscribing" };

/** GET só lê. O POST nativo conserva os guards e a reserva de checkout. */
export default async function SubscribePage({ searchParams }: {
  searchParams: Promise<{ retomar?: string; voltou?: string }>;
}) {
  const user = await requireAuth();
  const ativa = await activeOrganizationWithoutGate(user);
  if (!ativa) redirect("/get-started");
  if (!canContinueSubscriptionSignup(user, ativa.role)) redirect("/account-suspended");
  await requireMfaProof();
  const db = createAdminClient();
  if (!(await isModuleEnabled(db, "cobranca"))) redirect("/app");
  const t = (v: string) => translate(v, user.idioma);
  // Leitura que falha não derruba a tela: sem estado não há continuação
  // automática, e a pessoa fica com "tentar de novo", o suporte e o Sair.
  const indisponivel = async (motivo: string, codigo?: string) => {
    logger.warn("cobranca.contratar.leitura_indisponivel", { organizationId: ativa.orgId, motivo, code: codigo });
    return (
      <Moldura t={t} idioma={user.idioma} nome={ativa.name} suporte={await supportEmail()}>
        <p role="alert">{t("We couldn't load your subscription right now. Try again in a moment; your plan is saved.")}</p>
        <Button asChild><a href={SUBSCRIPTION_SIGNUP_PATH}>{t("Try again")}</a></Button>
      </Moldura>
    );
  };
  const [org, assinatura] = await Promise.all([
    db.from("organizations").select("status, suspended_kind, cnpj").eq("id", ativa.orgId).maybeSingle(),
    db.from("billing_subscriptions").select("plano_id:plan_id, estado:status, pagamento_inicial_pendente:initial_payment_pending, periodo_pago_desde:paid_period_started_at, provedor:provider, provedor_cliente_id:provider_customer_id, checkout_url, link_de_pagamento:payment_link")
      .eq("organization_id", ativa.orgId).maybeSingle(),
  ]);
  if (org.error || assinatura.error || !org.data) {
    return indisponivel("estado", org.error?.code ?? assinatura.error?.code ?? "organizacao_ausente");
  }
  if (isOperating(org.data.status)) redirect("/onboarding/welcome");
  const subMapped = assinatura.data ? mapSubValuesFromDb(assinatura.data) : null;
  if (org.data.suspended_kind !== "cobranca" || !firstPaymentPending(subMapped)) redirect("/account-suspended");
  const a = subMapped!;
  const { data: planoRaw, error } = await db.from("billing_plans").select("id, nome:name, preco_cents:price_cents, moeda:currency, intervalo:billing_interval")
    .eq("id", a.plano_id).maybeSingle();
  const plano = planoRaw ? mapPlanValuesFromDb(planoRaw) : null;
  if (error || !plano) return indisponivel("plano", error?.code ?? "plano_ausente");
  let intencao: Awaited<ReturnType<typeof readSubscriptionSignupIntent>> = null;
  let intencaoIlegivel = false;
  try {
    intencao = await readSubscriptionSignupIntent(db, user.id, ativa.orgId);
  } catch (e) {
    intencaoIlegivel = true;
    logger.warn("cobranca.contratar.leitura_indisponivel", { organizationId: ativa.orgId, motivo: "intencao", erro: e instanceof Error ? e.message : "desconhecido" });
  }
  const params = await searchParams;
  const provedor = (a.provedor as BillingProvider | null) ?? await installationProvider();
  const preco = formatCents(Number(plano.preco_cents), String(plano.moeda));
  // Quem já tem fatura ou cliente no provedor não é mandado de novo ao checkout
  // a cada visita: continua pelo botão ou pelo "Já paguei".
  const semCheckoutAnterior = a.checkout_url === null && a.provedor_cliente_id === null;
  return (
    <Moldura t={t} idioma={user.idioma} nome={ativa.name} suporte={intencaoIlegivel ? await supportEmail() : ""}>
      <section aria-label={t("Chosen plan")} className="rounded-md border p-4">
        <h2 className="font-semibold">{plano.nome}</h2>
        <p>{preco} / {t(plano.intervalo === "ano" ? "year · annual payment upfront" : "mês")}</p>
      </section>
      <p className="text-sm text-muted-foreground">{t("Access will be granted once the payment is confirmed. After that, you can set up your workspace.")}</p>
      <ContinuePayment
        temIntencao={intencao !== null}
        automatico={intencao !== null && semCheckoutAnterior && params.retomar !== "1" && params.voltou !== "1"}
        provedor={provedor} clienteExiste={a.provedor_cliente_id !== null}
        documentoInicial={signupSuggestion(org.data.cnpj)} voltou={params.voltou === "1"}
        cancelada={a.estado === "cancelada"}
      />
    </Moldura>
  );
}

/** O cartão da contratação: cabeçalho, conteúdo, contato do suporte (quando há) e as saídas. */
function Moldura({ t, idioma, nome, suporte, children }: {
  t: (v: string) => string; idioma: Idioma; nome: string; suporte: string; children: ReactNode;
}) {
  return (
    <IdiomaProvider locale={idioma}>
      <main className="flex min-h-screen flex-col items-center gap-8 p-4 sm:p-8">
        <Card className="w-full max-w-xl space-y-5 p-8">
          <p className="text-sm text-muted-foreground">{t("Account confirmed · Payment · First steps")}</p>
          <h1 className="text-2xl font-semibold">{t("Continue your subscription")}</h1>
          <p>{nome}</p>
          {children}
          {suporte && (
            <p className="text-sm text-muted-foreground">
              {t("Need help?")} {t("Contact support:")}{" "}
              <a href={`mailto:${suporte}`} className="underline underline-offset-4">{suporte}</a>
            </p>
          )}
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <Link href="/account-suspended?ajuda=1">{t("Need help?")}</Link>
            <form action={signOut}><Button variant="ghost" type="submit">{t("Log out")}</Button></form>
          </div>
        </Card>
      </main>
    </IdiomaProvider>
  );
}
