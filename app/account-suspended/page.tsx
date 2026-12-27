import { redirect } from "next/navigation";
import { z } from "zod";

import { signOut } from "@/app/actions/auth/signOut";
import { LgpdRequestDetail } from "@/app/app/lgpd/requests/[id]/_client";
import { RequestsTable } from "@/app/app/lgpd/requests/RequestsTable";
import { OtherOrganizations } from "@/app/onboarding/_components/OtherOrganizations";
import { SubscriptionActions } from "@/components/billing/SubscriptionActions";
import { SubscriptionPanel } from "@/components/billing/SubscriptionDashboard";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { activeOrganizationWithoutGate, requireAuth } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { supportEmail } from "@/lib/branding/exit";
import { readHubDashboard, hubDisplayContent } from "@/lib/billing/hub";
import { SUBSCRIPTION_SIGNUP_PATH, canContinueSubscriptionSignup, firstPaymentPending } from "@/lib/billing/contratacao";
import { mapSubValuesFromDb } from "@/lib/billing/db-columns";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import { translate } from "@/lib/i18n/dicionario";
import { isModuleEnabled } from "@/lib/installation/modules";
import { logger } from "@/lib/logger";
import { isOperating, suspensionType } from "@/lib/organization/operante";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Account suspended",
};

const REQUEST_ID = z.uuid();

/** The HUB for people in a suspended company (reseller billing spec, §9). */
export default async function AccountSuspendedPage({
  searchParams,
}: {
  searchParams: Promise<{ pedido?: string; voltou?: string; ajuda?: string }>;
}) {
  const user = await requireAuth();
  const activeOrg = await activeOrganizationWithoutGate(user);
  if (!activeOrg) redirect("/app");

  // Use the service role with IDs from the SESSION (the active organization and the
  // user's own memberships), never from the URL.
  const ids = [...new Set([activeOrg.orgId, ...user.organizations.map((o) => o.organization_id)])];
  const admin = createAdminClient();
  const { data: orgs, error } = await admin
    .from("organizations")
    .select("id, status, suspended_kind")
    .in("id", ids);
  // A failed read is not an answer: redirecting on a guess
  // would trap the user in a loop with the `/app` layout.
  if (error) throw new Error(`account_suspended_status_indisponivel: ${error.message}`);
  const statusById = new Map((orgs ?? []).map((o) => [o.id, o.status]));
  const activeOrgSuspensionKind = suspensionType(
    statusById.get(activeOrg.orgId),
    (orgs ?? []).find((o) => o.id === activeOrg.orgId)?.suspended_kind ?? null,
  );
  // Return to `/app` only when BOTH checks used by the `/app` layout say
  // the organization is operational:
  const { pedido: requestId, voltou: returned, ajuda: help } = await searchParams;
  const validRequestId = REQUEST_ID.safeParse(requestId).success ? requestId : undefined;
  if (isOperating(activeOrg.org_status) && isOperating(statusById.get(activeOrg.orgId))) {
    redirect(validRequestId ? `/app/lgpd/requests/${validRequestId}` : "/app");
  }

  const locale = user.idioma;
  const t = (text: string) => translate(text, locale);
  // The SAME rule used by the `/app/lgpd/requests` page and the `/api/v1/lgpd/**` routes.
  const canAdminister =
    (user.is_platform_admin && !user.support) || ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin;
  // Billing spec §9: suspended FOR NON-PAYMENT + administrator →
  // the payment dashboard. A failed dashboard read does NOT break the hub: it falls back to "contato".
  const isBillingEnabled = activeOrgSuspensionKind === "cobranca" && (await isModuleEnabled(admin, "cobranca"));
  const dashboard = isBillingEnabled && canAdminister ? await readHubDashboard(admin, activeOrg.orgId) : null;
  // The UI does not mistake a new purchase for overdue debt. Regular users
  // still have no financial actions; an LGPD request never loses its destination.
  const initialPayment = isBillingEnabled
    ? await admin.from("billing_subscriptions")
      .select("estado:status, pagamento_inicial_pendente:initial_payment_pending, periodo_pago_desde:paid_period_started_at").eq("organization_id", activeOrg.orgId).maybeSingle()
    : null;
  // A failed read does NOT break the hub (Log out, support, and LGPD live here): it stays
  // on "account suspended", which is what the screen showed before it knew about the purchase.
  if (initialPayment?.error) {
    logger.warn("account_suspended.primeiro_pagamento_indisponivel", { organizationId: activeOrg.orgId, code: initialPayment.error.code });
  }
  const isFirstPaymentPending = initialPayment?.error ? false : firstPaymentPending(initialPayment?.data ? mapSubValuesFromDb(initialPayment.data) : null);
  const canContinueSignup = canContinueSubscriptionSignup(user, activeOrg.role);
  if (isFirstPaymentPending && canContinueSignup && !validRequestId && help !== "1") {
    redirect(`${SUBSCRIPTION_SIGNUP_PATH}${returned === "1" ? "?voltou=1&retomar=1" : ""}`);
  }
  const hubView = hubDisplayContent({ administra: canAdminister, tipo: activeOrgSuspensionKind, cobrancaLigada: isBillingEnabled, temAssinatura: dashboard?.assinatura != null });
  // "Need help?" (from sign-up) arrives with `?ajuda=1`: administrators
  // see the support contact even when the screen shows payment.
  const isHelpRequested = help === "1";
  const supportEmailValue = canAdminister && (hubView === "contato" || isHelpRequested) ? await supportEmail() : "";
  const otherOrganizations = user.organizations
    .filter((o) => o.organization_id !== activeOrg.orgId && isOperating(statusById.get(o.organization_id)))
    .map((o) => ({ id: o.organization_id, nome: o.organization_name }));
  const openRequestId = canAdminister ? validRequestId : undefined;

  return (
    <IdiomaProvider locale={locale}>
      <main className="flex min-h-screen flex-col items-center gap-8 p-4 sm:p-8">
        <Card className="w-full max-w-md space-y-4 p-8 text-center">
          <h1 className="text-2xl font-semibold">{t(isFirstPaymentPending ? "Awaiting first payment" : "Account suspended")}</h1>
          {/* People in multiple companies need to know WHICH one was suspended. Data, not UI copy: no t(). */}
          <p className="text-base font-medium">{activeOrg.name}</p>
          {isFirstPaymentPending ? (
            <p className="text-sm text-muted-foreground">{t("The subscription has not been completed yet. Whoever manages this company can continue to payment.")}</p>
          ) : hubView === "pagamento" ? (
            <p className="text-sm text-muted-foreground">
              {t("The account was suspended for non-payment. Access is reviewed once the payment is confirmed.")}
            </p>
          ) : !canAdminister ? (
            <p className="text-sm text-muted-foreground">
              {t("Your account is suspended. Let your company's administrator know.")}
            </p>
          ) : supportEmailValue ? (
            <p className="text-sm text-muted-foreground">
              {t("Your account is suspended. Contact")}{" "}
              <a
                href={`mailto:${supportEmailValue}`}
                className="underline underline-offset-4 hover:text-foreground transition-colors"
              >
                {supportEmailValue}
              </a>{" "}
              {t("for more information.")}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t(
                "Your account is suspended. Talk to whoever administers this system to find out why and how to reactivate it.",
              )}
            </p>
          )}
          {isHelpRequested && supportEmailValue && (isFirstPaymentPending || hubView === "pagamento") && (
            <p className="text-sm text-muted-foreground">
              {t("Need help?")} {t("Contact support:")}{" "}
              <a href={`mailto:${supportEmailValue}`} className="underline underline-offset-4 hover:text-foreground transition-colors">
                {supportEmailValue}
              </a>
            </p>
          )}
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            <OtherOrganizations outras={otherOrganizations} />
            {/* End the session, like the sibling /acesso-revogado: a link to /login
                left the person signed in, and the next visit to /app brought them back here. */}
            <form action={signOut}>
              <Button type="submit" variant="outline">
                {t("Log out")}
              </Button>
            </form>
          </div>
        </Card>
        {isFirstPaymentPending && canContinueSignup && (
          <Button asChild><a href={SUBSCRIPTION_SIGNUP_PATH}>{t("Continue to payment")}</a></Button>
        )}
        {!isFirstPaymentPending && hubView === "pagamento" && dashboard?.assinatura && (
          <section aria-label={t("Payment")} className="w-full max-w-xl space-y-4">
            <SubscriptionPanel dados={dashboard} idioma={locale} />
            <SubscriptionActions
              estado={dashboard.assinatura.estado}
              temProvedor={dashboard.assinatura.provedor !== null}
              assinaturasVivas={dashboard.assinatura.assinaturas_vivas}
              linkDePagamento={dashboard.assinatura.link_de_pagamento}
              cancelaNoFim={dashboard.assinatura.cancela_no_fim}
              planosParaTroca={[]}
              planoAtual={dashboard.plano ? { id: dashboard.plano.id, nome: dashboard.plano.nome, preco_cents: dashboard.plano.preco_cents, moeda: dashboard.plano.moeda, intervalo: dashboard.plano.intervalo, max_assentos: dashboard.plano.max_assentos, max_canais: dashboard.plano.max_canais, teto_ia_usd_cents: dashboard.plano.teto_ia_usd_cents } : null}
              periodoPagoDesde={dashboard.assinatura.periodo_pago_desde}
              proximoVencimento={dashboard.assinatura.proximo_vencimento}
              trocaPagamentoUrl={dashboard.assinatura.troca_pagamento_url}
              trocaStatus={dashboard.assinatura.troca_status}
              instanteCalculo={new Date().toISOString()}
              provedor={dashboard.checkout.provedor}
              documentoDoCadastro={dashboard.checkout.documentoDoCadastro}
              fuso={dashboard.fuso}
              voltouDoCheckout={returned === "1"}
              noHub
            />
          </section>
        )}
        {canAdminister && (
          <section aria-labelledby="lgpd-no-hub" className="w-full max-w-5xl space-y-4">
            <header className="space-y-1">
              <h2 id="lgpd-no-hub" className="text-lg font-semibold">
                {t("LGPD requests")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {t("Your clients' LGPD requests keep their deadlines during the suspension.")}
              </p>
            </header>
            {openRequestId ? (
              <LgpdRequestDetail id={openRequestId} hrefDaLista="/account-suspended" />
            ) : (
              <RequestsTable baseDoPedido="/account-suspended?pedido=" />
            )}
          </section>
        )}
      </main>
    </IdiomaProvider>
  );
}
