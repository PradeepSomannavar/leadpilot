import type { SupabaseClient } from "@supabase/supabase-js";

import { installationProvider } from "@/lib/billing/settings";
import { mapSubValuesFromDb } from "@/lib/billing/db-columns";
import { providerMode } from "@/lib/billing/providers";
import { billingTestBase } from "@/lib/billing/providers/test-base";
import { billingWebhookUrl } from "@/lib/billing/url";
import type { Mode, BillingProvider } from "@/lib/billing/vocabulary";
import { emailConfigured } from "@/lib/email/router";
import { env } from "@/lib/env";
import { screenState } from "@/lib/installation/config";

export interface OverviewData {
  provedor: BillingProvider | null;
  modo: Mode | null;
  chaveLast4: string | null;
  urlDoWebhook: string | null;
  ultimoAvisoEm: string | null;
  ultimaLeituraEm: string | null;
  compraConcluida: boolean;
  emailPronto: boolean;
  planoDoCadastro: boolean;
  problemas: {
    credencialInvalida: number;
    cobrancaDupla: number;
    pagouCancelada: number;
    avisosComErro: number;
    avisosRecusados: number;
  };
}

export interface ChecklistStep {
  id: "chave" | "plano" | "aviso" | "compra" | "email" | "publicar";
  feito: boolean;
  titulo: string;
  comoFazer: string;
  href: string | null;
}

const KEY_OF_PROVIDER: Record<BillingProvider, string> = { stripe: "STRIPE_SECRET_KEY", asaas: "ASAAS_API_KEY" };

export async function readOverview(admin: SupabaseClient): Promise<OverviewData> {
  const provider = await installationProvider();
  const keyOfCatalog = provider === null ? null : KEY_OF_PROVIDER[provider];
  const since24h = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const [mode, key, notice, set, rows, noticesWithError, rejectedItems, planOfRegistration, emailReady] = await Promise.all([
    provider === null ? null : providerMode(provider),
    keyOfCatalog === null ? null : screenState(keyOfCatalog, true),
    provider === null
      ? { data: null, error: null }
      : admin
          .from("webhook_events_log")
          .select("received_at")
          .eq("provider", provider)
          .eq("valid_signature", true)
          .order("received_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
    admin.rpc("fn_billing_reconcilable_subscriptions").order("relida_em", { ascending: false, nullsFirst: false }).limit(1),
    admin.from("billing_subscriptions").select("estado:status, ultimo_erro:last_error, assinaturas_vivas:live_subscription_count, provedor:provider").not("provider", "is", null),
    admin
      .from("webhook_events_log")
      .select("id", { count: "exact", head: true })
      .in("provider", ["stripe", "asaas"])
      .eq("valid_signature", true)
      .in("status", ["error", "dead"]),
    admin
      .from("webhook_events_log")
      .select("id", { count: "exact", head: true })
      .in("provider", ["stripe", "asaas"])
      .eq("valid_signature", false)
      .gte("received_at", since24h),
    admin.from("billing_plans").select("id").eq("default_at_signup", true).is("archived_at", null).limit(1).maybeSingle(),
    emailConfigured(),
  ]);
  if (notice.error || set.error || rows.error || noticesWithError.error || rejectedItems.error || planOfRegistration.error) {
    throw new Error("billing: unreadable overview");
  }
  const reread = ((set.data ?? []) as Array<{ relida_em: string | null }>)
    .map((l) => l.relida_em)
    .filter((v): v is string => v !== null)
    .sort();
  const subscriptions = ((rows.data ?? []) as Array<{ estado: string; ultimo_erro: string | null; assinaturas_vivas: number; provedor?: string | null }>).map(mapSubValuesFromDb);
  return {
    provedor: provider,
    modo: mode,
    chaveLast4: key?.last4 ?? null,
    urlDoWebhook: billingWebhookUrl(env.NEXT_PUBLIC_APP_URL ?? "", provider ?? "stripe", billingTestBase() !== null),
    ultimoAvisoEm: (notice.data as { received_at: string } | null)?.received_at ?? null,
    ultimaLeituraEm: reread.at(-1) ?? null,
    compraConcluida: subscriptions.some(
      (a) => a.estado === "ativa" || (a.estado === "trial" && a.assinaturas_vivas > 0 && a.provedor !== "asaas"),
    ),
    emailPronto: emailReady,
    planoDoCadastro: planOfRegistration.data !== null,
    problemas: {
      credencialInvalida: subscriptions.filter((a) => a.ultimo_erro === "invalid_provider_credential").length,
      cobrancaDupla: subscriptions.filter((a) => a.assinaturas_vivas > 1).length,
      pagouCancelada: subscriptions.filter((a) => a.ultimo_erro === "pagamento_de_assinatura_cancelada").length,
      avisosComErro: noticesWithError.count ?? 0,
      avisosRecusados: rejectedItems.count ?? 0,
    },
  };
}

export function buildChecklist(d: OverviewData): ChecklistStep[] {
  const asaas = d.provedor === "asaas";
  return [
    {
      id: "chave",
      feito: d.provedor !== null && d.chaveLast4 !== null,
      titulo: "Connect your payment provider account",
      comoFazer:
        d.urlDoWebhook === null
          ? "First: your system needs to be at a public https address (e.g.: https://crm.example.com). Set up the domain with HTTPS and come back here."
          : "On the Connection tab, paste the secret test key and click Test and connect.",
      href: "/admin/billing?aba=conexao",
    },
    {
      id: "plano",
      feito: d.planoDoCadastro,
      titulo: "Create a plan and mark the sign-up one",
      comoFazer:
        "On the Plans tab, create the plan companies will subscribe to and click Use at sign-up. Without it, new sign-ups don't get a free trial or have anything to subscribe to.",
      href: "/admin/billing?aba=planos",
    },
    {
      id: "aviso",
      feito: d.ultimoAvisoEm !== null || (!asaas && d.compraConcluida),
      titulo: "Receive the first payment notification",
      comoFazer: asaas
        ? "It arrives on its own when someone subscribes or pays. If, when connecting, the system asked you to register the notification by hand in Asaas, check the URL and token there (lost the token? Connect again to generate another one). The test purchase in the next step triggers the first notification."
        : "It arrives on its own when someone pays. Make the test purchase in the next step.",
      href: asaas ? "/admin/billing?aba=conexao" : null,
    },
    {
      id: "compra",
      feito: d.compraConcluida,
      titulo: "Complete a test purchase",
      comoFazer:
        d.modo === "producao"
          ? "In production, make a real low-value purchase with one of your companies and cancel it afterwards — or skip this step."
          : asaas
            ? "Create a test company with another email of yours (e.g.: you+test@example.com), open the invitation in a private window, click Subscribe in Plan and billing providing a valid CPF and, in the Asaas sandbox dashboard, confirm receipt of the charge."
            : "Create a test company with another email of yours (e.g.: you+test@yourdomain.com), open the invitation in a private window, click Subscribe in Plan and billing and pay with card 4242 4242 4242 4242 (any future expiry date and any CVC).",
      href: "/admin/tenants/new",
    },
    {
      id: "email",
      feito: d.emailPronto,
      titulo: "Set up email sending",
      comoFazer: "Without email, overdue alerts only appear inside the system.",
      href: "/admin/email",
    },
    {
      id: "publicar",
      feito: d.modo === "producao",
      titulo: "Switch to the production key",
      comoFazer: asaas
        ? "When the test purchase works, paste the Asaas production key (it starts with $aact_prod_) in Connection. Until then, real customers can NOT pay."
        : "When the test purchase works, paste the production key (sk_live_ or rk_live_) in Connection. Until then, real customers can NOT pay.",
      href: "/admin/billing?aba=conexao",
    },
  ];
}

export function delayedReading(last: string | null, nowLocal: Date, hours: number): boolean {
  return last !== null && nowLocal.getTime() - Date.parse(last) > hours * 3_600_000;
}
