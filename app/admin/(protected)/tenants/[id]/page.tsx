import { CardDeAgencia } from "@/components/admin/tenants/CardDeAgencia";
import { requirePlatformAdmin } from "@/lib/auth/requirePlatformAdmin";
import { z } from "zod";

import { CartaoDaIaDoMolde, type IaDoMolde } from "@/components/admin/tenants/CartaoDaIaDoMolde";
import {
  CardDeCobranca,
  type AssinaturaDoCard,
  type PlanoDoCard,
} from "@/components/admin/tenants/CardDeCobranca";
import { installationProvider } from "@/lib/cobranca/configuracao";
import { requiresDocument, signupSuggestion } from "@/lib/cobranca/documento";
import type { BillingProvider } from "@/lib/cobranca/vocabulario";
import { loadAuthUser } from "@/lib/auth/server";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { isModuleEnabled } from "@/lib/instalacao/modulos";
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
        <CardDeAgencia
          organizationId={id}
          inicial={agencyData.config ?? { habilitada: false, limite_clientes: 0 }}
          utilizadas={agencyData.utilizadas}
          podeEditar={ctx.platformAdmin.scope === "full"}
        />
      )}
      {templateAi && <CartaoDaIaDoMolde ia={templateAi} />}
      {billingInfo && <CardDeCobranca orgId={id} {...billingInfo} />}
    </div>
  );
}

/** `null` when the `agencias` module is disabled (doc 321): the card is not read. */
async function readTenantAgency(orgId: string) {
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "agencias"))) return null;
  const [config, customers] = await Promise.all([
    admin
      .from("agencia_configuracoes")
      .select("habilitada, limite_clientes, clientes_inclusos")
      .eq("organization_id", orgId)
      .maybeSingle(),
    admin
      .from("agencia_clientes")
      .select("organization_id", { count: "exact", head: true })
      .eq("agencia_id", orgId),
  ]);
  if (config.error || customers.error)
    throw new Error("Couldn't load the agency settings.");
  return { config: config.data, utilizadas: customers.count ?? 0 };
}

/**
 * Was the company created with the installation's template AI (migration 9096)?
 * The source is the `ai.molde_de_ia_aplicado` row the trigger wrote to ITS audit log. …
 */
async function readTemplateAi(orgId: string): Promise<IaDoMolde | null> {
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
    admin.from("cobranca_planos").select("id, nome, arquivado_em").order("nome"),
    admin
      .from("cobranca_assinaturas")
      .select(
        "plano_id, estado, trial_ate, prazo_extra_ate, provedor, plano_agendado_id, proximo_vencimento, provedor_cliente_id",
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
  // The provider customer ID only determines whether the document is requested;
  // it is not passed to the customer component.
  const { provedor_cliente_id: providerCustomer, ...missingProviderId } = subscription.data ?? {
    provedor_cliente_id: null,
  };
  return {
    planos: (plans.data ?? []) as PlanoDoCard[],
    assinatura: (subscription.data ? missingProviderId : null) as AssinaturaDoCard | null,
    pedeDocumento: requiresDocument(
      (subscription.data?.provedor ?? configuredProvider) as BillingProvider | null,
      providerCustomer !== null,
    ),
    documentoDoCadastro: signupSuggestion(org.data?.cnpj ?? null),
    suspensaPorCobranca:
      org.data?.status === "suspended" && org.data?.suspended_kind === "cobranca",
    rotuloAntigo: typeof label === "string" && label !== "" ? label : null,
  };
}
