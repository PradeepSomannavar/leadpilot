import { AgencyCard } from "@/components/admin/tenants/AgencyCard";
import { requirePlatformAdmin } from "@/lib/auth/requirePlatformAdmin";
import { z } from "zod";

import { AiTemplateCard, type TemplateAi } from "@/components/admin/tenants/CardOfTemplateAI";
import {
  BillingCard,
  type CardSubscription,
  type CardPlan,
} from "@/components/admin/tenants/BillingCard";
import { installationProvider } from "@/lib/billing/settings";
import { mapSubValuesFromDb } from "@/lib/billing/db-columns";
import { requiresDocument, signupSuggestion } from "@/lib/billing/document";
import type { BillingProvider } from "@/lib/billing/vocabulary";
import { loadAuthUser } from "@/lib/auth/server";
import { tagDeIdioma } from "@/lib/i18n/dates";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";

import { TenantOverviewClient } from "./_client";

interface TenantDetailPageProps {
  params: Promise<{ id: string }>;
}

export default async function TenantDetailPage({ params }: TenantDetailPageProps) {
  const { id } = await params;
  const [billingInfo, templateAi, ctx, agencyData] = await Promise.all([
    readTenantBilling(id),
    readTemplateAi(id),
    requirePlatformAdmin(),
    readTenantAgency(id),
  ]);
  return (
    <div className="space-y-6">
      <TenantOverviewClient id={id} cobrancaLigada={billingInfo !== null} />
      {agencyData && (
        <AgencyCard
          organizationId={id}
          inicial={agencyData.config ?? { habilitada: false, limite_clientes: 0 }}
          utilizadas={agencyData.utilizadas}
          podeEditar={ctx.platformAdmin.scope === "full"}
        />
      )}
      {templateAi && <AiTemplateCard ia={templateAi} />}
      {billingInfo && <BillingCard orgId={id} {...billingInfo} />}
    </div>
  );
}

/** `null` when the `agencias` module is disabled (doc 321): the card is not read. */
async function readTenantAgency(orgId: string) {
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "agencias"))) return null;
  const [config, customers] = await Promise.all([
    admin
      .from("agency_settings")
      .select("habilitada:enabled, limite_clientes:client_limit, clientes_inclusos:clients_included")
      .eq("organization_id", orgId)
      .maybeSingle(),
    admin
      .from("agency_clients")
      .select("organization_id", { count: "exact", head: true })
      .eq("agency_id", orgId),
  ]);
  if (config.error || customers.error)
    throw new Error("Couldn't load the agency settings.");
  return { config: config.data, utilizadas: customers.count ?? 0 };
}

/**
 * Was the company created with the installation's template AI (migration 9096)?
 * The source is the `ai.molde_de_ia_aplicado` row the trigger wrote to ITS audit log. …
 */
async function readTemplateAi(orgId: string): Promise<TemplateAi | null> {
  if (!z.string().uuid().safeParse(orgId).success) return null;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("api_audit_log")
    .select("created_at, metadata")
    .eq("organization_id", orgId)
    .eq("action", "ai.molde_de_ia_aplicado")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  const meta = (data.metadata ?? {}) as {
    molde_org_id?: unknown;
    funcoes_copiadas?: unknown;
    padrao?: { default_model?: unknown } | null;
  };
  let templateName: string | null = null;
  if (typeof meta.molde_org_id === "string") {
    const { data: templateOrganization } = await admin
      .from("organizations")
      .select("display_name")
      .eq("id", meta.molde_org_id)
      .maybeSingle();
    templateName =
      (templateOrganization as { display_name?: string | null } | null)?.display_name?.trim() || null;
  }
  const user = await loadAuthUser();
  return {
    nomeDoMolde: templateName,
    funcoes: typeof meta.funcoes_copiadas === "number" ? meta.funcoes_copiadas : 0,
    padrao: typeof meta.padrao?.default_model === "string" ? meta.padrao.default_model : null,
    // Formatted HERE with a fixed timezone: formatting on the client would make
    // the served HTML and hydration differ. Same reason and choice as `/admin/sistema`.
    quando: new Date(data.created_at as string).toLocaleString(
      tagDeIdioma(user?.idioma ?? normalizeLanguage(null)),
      {
        timeZone: "America/Sao_Paulo",
        dateStyle: "short",
        timeStyle: "short",
      },
    ),
  };
}

/**
 * The Billing card (billing spec §9). `null` = the key is disabled: the page
 * remains as it always was. A failed read THROWS:
 */
async function readTenantBilling(orgId: string) {
  // A non-UUID ID would cause 22P02 in PostgREST and this page would THROW (500);
  // without the card, TenantOverviewClient already shows "could not load".
  if (!z.string().uuid().safeParse(orgId).success) return null;
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "cobranca"))) return null;
  const [plans, subscription, org, configuredProvider] = await Promise.all([
    admin.from("billing_plans").select("id, nome:name, arquivado_em:archived_at").order("name"),
    admin
      .from("billing_subscriptions")
      .select(
        "plano_id:plan_id, estado:status, trial_ate:trial_ends_at, prazo_extra_ate:grace_until, provedor:provider, plano_agendado_id:scheduled_plan_id, proximo_vencimento:next_due_at, provedor_cliente_id:provider_customer_id",
      )
      .eq("organization_id", orgId)
      .maybeSingle(),
    admin
      .from("organizations")
      .select("status, suspended_kind, settings, cnpj")
      .eq("id", orgId)
      .maybeSingle(),
    installationProvider(),
  ]);
  if (plans.error || subscription.error || org.error) {
    throw new Error(
      `tenant billing: read failed (${plans.error?.code ?? subscription.error?.code ?? org.error?.code})`,
    );
  }
  const label = (org.data?.settings as { plan?: unknown } | null)?.plan;
  const subData = subscription.data ? mapSubValuesFromDb(subscription.data as unknown as Record<string, unknown>) : null;
  const { provedor_cliente_id: providerCustomer, ...missingProviderId } = (subData ?? {
    provedor_cliente_id: null,
  }) as { provedor_cliente_id: string | null; [k: string]: unknown };
  return {
    planos: (plans.data ?? []) as CardPlan[],
    assinatura: (subData ? missingProviderId : null) as CardSubscription | null,
    pedeDocumento: requiresDocument(
      ((subData?.provedor as BillingProvider | null | undefined) ?? configuredProvider) as BillingProvider | null,
      providerCustomer !== null,
    ),
    documentoDoCadastro: signupSuggestion(org.data?.cnpj ?? null),
    suspensaPorCobranca:
      org.data?.status === "suspended" && org.data?.suspended_kind === "cobranca",
    rotuloAntigo: typeof label === "string" && label !== "" ? label : null,
  };
}
