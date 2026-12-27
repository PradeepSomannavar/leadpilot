import Link from "next/link";
import { notFound } from "next/navigation";

import { CopyPaymentLink } from "@/components/admin/billing/CopyPaymentLink";
import { requirePlatformAdmin } from "@/lib/auth/requirePlatformAdmin";
import { gracePeriodDays } from "@/lib/billing/settings";
import { ERROR_LABEL, STATE_LABEL } from "@/lib/billing/labels";
import { delayedReading, readOverview, buildChecklist } from "@/lib/billing/overview";
import type { ReadError, SubscriptionState } from "@/lib/billing/vocabulary";
import { translate } from "@/lib/i18n/dicionario";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { isModuleEnabled } from "@/lib/installation/modules";
import { BILLING_PLAN_SELECT_AS_PT, mapPlanValuesFromDb, mapSubValuesFromDb } from "@/lib/billing/db-columns";
import { createAdminClient } from "@/lib/supabase/admin";

import { BillingTabs } from "./_tabs";
import { BILLING_TABS, type BillingTab } from "./_tabs-list";
import { BillingConnection } from "./_connection";
import { InstallationPlans, type DisplayPlan } from "./_plans";
import { BillingDunningSchedule } from "./_dunning-schedule";
import { TestModeBanner, Overview } from "./_overview";

export const metadata = { title: "Billing — Platform Admin" };
export const dynamic = "force-dynamic";

interface ScreenClient {
  id: string;
  display_name: string;
  cobranca_assinaturas: {
    plano_id: string;
    plano_agendado_id: string | null;
    estado: SubscriptionState;
    trial_ate: string | null;
    prazo_extra_ate: string | null;
    proximo_vencimento: string | null;
    relida_em: string | null;
    ultimo_erro: ReadError | null;
    provedor: string | null;
    vencida_desde: string | null;
    link_de_pagamento: string | null;
  };
}

/**
 * /admin/cobranca (reseller billing spec §9), organized into tabs: Overview
 * (checklist, health, issues), Connection, Dunning schedule, Plans, and Customers.
 */
export default async function BillingPage({ searchParams }: { searchParams: Promise<{ aba?: string }> }) {
  const { user } = await requirePlatformAdmin();
  const idioma = normalizeLanguage((user.user_metadata?.locale as string | undefined) ?? null);
  const t = (text: string) => translate(text, idioma);
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "cobranca"))) notFound();
  const { aba: requestedTab } = await searchParams;
  const initialTab: BillingTab = BILLING_TABS.find((a) => a === requestedTab) ?? "visao-geral";

  const [plansResult, clientsResult, overview, graceDays] = await Promise.all([
    admin.from("billing_plans").select(BILLING_PLAN_SELECT_AS_PT).order("name"),
    admin
      .from("organizations")
      .select(
        "id, display_name, cobranca_assinaturas:billing_subscriptions!inner(plano_id:plan_id, plano_agendado_id:scheduled_plan_id, estado:status, trial_ate:trial_ends_at, prazo_extra_ate:grace_until, proximo_vencimento:next_due_at, relida_em:last_provider_read_at, ultimo_erro:last_error, provedor:provider, vencida_desde:past_due_since, link_de_pagamento:payment_link)",
      )
      .order("display_name"),
    readOverview(admin),
    gracePeriodDays(),
  ]);
  if (plansResult.error || clientsResult.error) {
    throw new Error(`billing: read failed (${plansResult.error?.code ?? clientsResult.error?.code})`);
  }
  const plans = ((plansResult.data ?? []) as unknown as DisplayPlan[]).map((p) => mapPlanValuesFromDb(p as unknown as Record<string, unknown>) as unknown as DisplayPlan);
  const planNameById = new Map(plans.map((p) => [p.id, p.nome]));
  const pagantes = ((clientsResult.data ?? []) as unknown as ScreenClient[]).map((c) => ({
    ...c,
    cobranca_assinaturas: mapSubValuesFromDb(c.cobranca_assinaturas as unknown as Record<string, unknown>) as unknown as ScreenClient["cobranca_assinaturas"],
  }));
  const data = new Intl.DateTimeFormat(idioma, { dateStyle: "short" });
  const formatDate = (v: string | null) => (v ? data.format(new Date(v)) : "—");
  const now = new Date();

  const clientsPanel =
    pagantes.length === 0 ? (
      <p className="text-sm text-muted-foreground">{t("No paying companies yet. Assign a plan in the company's panel, under Tenants.")}</p>
    ) : (
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-2 pr-4 font-medium">{t("Business")}</th>
              <th className="pr-4 font-medium">{t("Plan")}</th>
              <th className="pr-4 font-medium">{t("Status")}</th>
              <th className="pr-4 font-medium">{t("Next due date")}</th>
              <th className="pr-4 font-medium">{t("Overdue since")}</th>
              <th className="pr-4 font-medium">{t("Last read")}</th>
              <th className="pr-4 font-medium">{t("Issue")}</th>
              <th><span className="sr-only">{t("Open")}</span></th>
            </tr>
          </thead>
          <tbody>
            {pagantes.map((c) => {
              const a = c.cobranca_assinaturas;
              const isStale = a.provedor !== null && delayedReading(a.relida_em, now, 26);
              return (
                <tr key={c.id} className="border-t">
                  <td className="py-2 pr-4">{c.display_name}</td>
                  <td className="pr-4">
                    {planNameById.get(a.plano_id) ?? "—"}
                    {a.plano_agendado_id && ` → ${planNameById.get(a.plano_agendado_id) ?? "—"}`}
                  </td>
                  <td className="pr-4">{t(STATE_LABEL[a.estado])}</td>
                  <td className="pr-4">{formatDate(a.estado === "trial" ? a.trial_ate : a.proximo_vencimento)}</td>
                  <td className={a.estado === "em_atraso" ? "pr-4 text-error-fg" : "pr-4"}>{a.estado === "em_atraso" ? formatDate(a.vencida_desde) : "—"}</td>
                  <td className={isStale ? "pr-4 text-error-fg" : "pr-4"}>{a.provedor ? formatDate(a.relida_em) : "—"}</td>
                  <td className="pr-4">{a.ultimo_erro ? t(ERROR_LABEL[a.ultimo_erro]) : "—"}</td>
                  <td className="py-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {a.link_de_pagamento && <CopyPaymentLink link={a.link_de_pagamento} />}
                      <Link href={`/admin/tenants/${c.id}`} className="underline">{t("Open")}</Link>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("Billing your customers")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("The plans you sell and the companies that pay. A company without a plan is exempt: it doesn't pay and has no limits.")}
        </p>
      </header>
      <TestModeBanner modo={overview.modo} idioma={idioma} />
      <BillingTabs
        inicial={initialTab}
        paineis={{
          "visao-geral": <Overview dados={overview} checklist={buildChecklist(overview)} idioma={idioma} agora={now} />,
          conexao: <BillingConnection provedor={overview.provedor} modo={overview.modo} last4={overview.chaveLast4} urlDoWebhook={overview.urlDoWebhook} />,
          regua: <BillingDunningSchedule tolerancia={graceDays} />,
          planos: <InstallationPlans planos={plans} />,
          clientes: clientsPanel,
        }}
      />
    </div>
  );
}
