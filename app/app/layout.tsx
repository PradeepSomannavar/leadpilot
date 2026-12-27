import { InterfaceRefresh } from "@/hooks/auth/InterfaceRefresh";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import {
  requireMfaProof,
  isMfaEnrolled,
  loadAuthUser,
  requiresMfa,
  resolveActiveOrg,
} from "@/lib/auth/server";
import { DEFAULT_VISIBILITY_MODE, roleAtLeast, type VisibilityMode } from "@/lib/auth/types";
import { isCustomerByCalendarEnabled, isCustomerBySaleEnabled } from "@/lib/schemas/settings";
import { AuthProvider } from "@/hooks/auth/AuthProvider";
import { TagColorsProvider } from "@/components/tags/TagsColors";
import { AppShell } from "./_components/AppShell";
import { OrganizationBrandingStyle } from "./_components/OrganizationBrandStyle";
import { ExtensionThemeStyle } from "./_components/ExtensionThemeStyle";
import { MfaEnrollGate } from "@/components/auth/MfaEnrollGate";
import { brandingCss, ORGANIZATION_SCOPE } from "@/lib/branding/css";
import { extensionThemeCss, rawThemeRow, applicableTheme } from "@/lib/extensions/theme";
import { installationBranding } from "@/lib/branding/installation";
import { resolveOrganizationBranding } from "@/lib/branding/organization";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { enabledModules } from "@/lib/installation/modules";
import { enabledCapabilities } from "@/lib/organization/capabilities";
import { isTelephonyInUse } from "@/lib/telephony/in-usage";
import { isOperating } from "@/lib/organization/operante";
import {
  ImpersonateBanner,
} from "@/components/app/ImpersonateBanner";
import { ConnectionDownBanner } from "@/components/app/DownConnectionBanner";
import { BillingBand } from "@/components/billing/BillingBanner";
import { TopBanners } from "@/components/shell/TopBanners";
import { billingBand, type BillingBand as Faixa } from "@/lib/billing/banner";
import { mapSubValuesFromDb } from "@/lib/billing/db-columns";
import { logger } from "@/lib/logger";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import { listDisconnectedConnections, type DisconnectedConnection } from "@/lib/channels/health";
import { VoiceCallProvider } from "@/components/voice/VoiceCallContext";
import { FooterOccupancyProvider } from "@/lib/ui/footer-busy";
import { wasAccessRevoked } from "@/lib/auth/revoked-membership";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await loadAuthUser();
  if (!user) redirect("/login");

  let activeOrg = await resolveActiveOrg(user);

  if (!activeOrg && !user.support && (await wasAccessRevoked(user.id))) {
    redirect("/acesso-revogado");
  }

  let cssDaOrganizacao: string | null = null;
  let cssDoTemaDaExtensao: string | null = null;

  // EPIC-02: gate /app/* on completed onboarding.
  // EPIC-11: gate /app/* on org not being suspended (S-11.08).
  let conexoesCaidas: DisconnectedConnection[] = [];
  let faixa: Faixa = null;
  let orgFuso: string | null = null;
  let enrolled = false;
  let needsMfaGate = false;

  if (activeOrg) {
    const admin = createAdminClient();
    const temaDaExtensao = lerCssDoTemaDaExtensao(admin, activeOrg.orgId);

    const daSessao = await createClient();

    const [orgRes, conexoes, isEnrolled, mfaRequired, modulos, telefonia] = await Promise.all([
      admin
        .from("organizations")
        .select("onboarded_at, status, settings, timezone")
        .eq("id", activeOrg.orgId)
        .maybeSingle(),
      listDisconnectedConnections(daSessao, activeOrg.orgId),
      isMfaEnrolled(),
      requiresMfa(
        activeOrg.role,
        user.is_platform_admin,
        user.id,
        activeOrg.orgId,
      ),
      enabledModules(admin),
      isTelephonyInUse(admin, activeOrg.orgId),
    ]);

    const orgRow = orgRes.data;
    if (orgRes.error) {
      throw new Error(`organizacao_ilegivel: ${orgRes.error.message}`);
    }
    conexoesCaidas = conexoes;
    enrolled = isEnrolled;
    needsMfaGate = mfaRequired;

    if (!isOperating(orgRow?.status)) redirect("/account-suspended");
    if (orgRow && !orgRow.onboarded_at && !user.support) redirect("/onboarding");
    const mode = (orgRow?.settings as { visibility_mode?: VisibilityMode } | null)
      ?.visibility_mode;
    activeOrg = {
      ...activeOrg,
      visibility_mode: mode ?? DEFAULT_VISIBILITY_MODE,
      cliente_pela_agenda: isCustomerByCalendarEnabled(orgRow?.settings),
      // uso:
      cliente_pela_venda: isCustomerBySaleEnabled(orgRow?.settings),
      modulos_ligados: modulos,
      capacidades_ligadas: enabledCapabilities(orgRow?.settings, modulos, telefonia),
    };

    if (modulos.includes("cobranca")) {
      const { data, error } = await admin
        .from("billing_subscriptions")
        .select("estado:status, trial_ate:trial_ends_at, vencida_desde:past_due_since, cancela_no_fim:cancel_at_period_end, proximo_vencimento:next_due_at, link_de_pagamento:payment_link, provedor:provider")
        .eq("organization_id", activeOrg.orgId)
        .maybeSingle();
      if (error) {
        logger.warn("app: assinatura ilegível — sem faixa da cobrança", {
          organization_id: activeOrg.orgId,
          codigo: error.code,
        });
      } else {
        orgFuso = orgRow?.timezone ?? null;
        faixa = billingBand(data ? mapSubValuesFromDb(data) : null, new Date(), roleAtLeast(activeOrg.role, "admin"));
      }
    }

    const marca = resolveOrganizationBranding(
      orgRow?.settings ?? null,
      await installationBranding(),
      env,
    );

    if (marca.origens.cor === "organizacao") {
      cssDaOrganizacao = brandingCss(marca.cor, ORGANIZATION_SCOPE).css;
    }

    cssDoTemaDaExtensao = await temaDaExtensao;

    const marcaDoTenant = {
      logoDarkUrl: marca.logoDarkUrl ?? null,
      ...(marca.origens.nome === "organizacao" ? { nome: marca.name } : {}),
      ...(marca.origens.logoUrl === "organizacao" && marca.logoUrl !== null
        ? { logoUrl: marca.logoUrl }
        : {}),
    };
    if (Object.keys(marcaDoTenant).length > 0) {
      activeOrg = { ...activeOrg, marca: marcaDoTenant };
    }
  } else {
    const [isEnrolled, mfaRequired] = await Promise.all([
      isMfaEnrolled(),
      requiresMfa(undefined, user.is_platform_admin, user.id, undefined),
    ]);
    enrolled = isEnrolled;
    needsMfaGate = mfaRequired;
  }

  await requireMfaProof();

  // Read sidebar collapsed state SSR to avoid flash.
  const store = await cookies();
  const collapsed = store.get("sidebar_collapsed")?.value === "1";

  const impersonating = user.support ? {
    agencyId: user.support.agency_id, tenantId: user.support.organization_id, tenantName: user.support.name,
    expiresAt: user.support.expires_at, accessMode: user.support.access_mode,
  } : null;

  // voz.
  const shell = (
    <FooterOccupancyProvider>
      <VoiceCallProvider>
        <AppShell
          sidebarCollapsed={collapsed}
          podeAtender={Boolean(activeOrg && roleAtLeast(activeOrg.role, "agent"))}
        >
          {children}
        </AppShell>
      </VoiceCallProvider>
    </FooterOccupancyProvider>
  );

  return (
    <IdiomaProvider locale={user.idioma}>
    <AuthProvider user={user} activeOrg={activeOrg}>
      {/*
        A COR DA ETIQUETA, uma leitura por tela.

        O chip aparece em LISTA — uma fila de duzentas conversas desenha quatro
        centenas deles — e todos consultam o mesmo mapa, montado uma vez aqui.
        Um `useQuery` por chip seria o mesmo cache (o react-query deduplica a
        rede), mas cada atualização acordaria todas as assinaturas.

        Dentro do `AuthProvider` porque a leitura é da organização ativa, e FORA
        do `AppShell` porque o gate de MFA substitui a casca: o mapa precisa
        sobreviver ao portão, e não ser relido quando ele sai.
      */}
      <TagColorsProvider>
      <InterfaceRefresh userId={user.id} org={activeOrg} support={!!user.support} />
      {/*
        O MARCADOR da marca da organização — o elemento cuja existência define o
        escopo `body:has([data-marca-org])` (lib/branding/css.ts).

        `contents` não gera caixa: no box tree os filhos continuam sendo filhos
        diretos do `<body>`, então nada de layout, `position` ou `flex` muda. O
        que este elemento existe para fazer é EXISTIR — e sumir junto com esta
        subárvore quando o logout navega para `/login`.

        Envolve TUDO, e não a div do `AppShell`, porque aquela div é irmã dos dois
        banners e é SUBSTITUÍDA quando o `MfaEnrollGate` bloqueia (ele renderiza
        um `fixed inset-0` no lugar dos children). O admin de tenant recém-criado
        veria a tela de cadastro de MFA — a PRIMEIRA tela dele — com a cor da
        instalação, e depois o resto do produto com a dele.
      */}
      <div data-marca-org="" className="contents">
        <OrganizationBrandingStyle css={cssDaOrganizacao} />
        <ExtensionThemeStyle css={cssDoTemaDaExtensao} />
        {/* As faixas medidas: a casca e o Inbox descontam a altura delas. */}
        <TopBanners>
          <ImpersonateBanner impersonating={impersonating} />
          <ConnectionDownBanner caidas={conexoesCaidas} />
          {faixa !== null && <BillingBand faixa={faixa} fuso={orgFuso} />}
        </TopBanners>
        {needsMfaGate ? (
          // Gate always mounted for MFA-required roles; it latches the blocking
          <MfaEnrollGate enrolled={enrolled}>{shell}</MfaEnrollGate>
        ) : (
          shell
        )}
      </div>
      </TagColorsProvider>
    </AuthProvider>
    </IdiomaProvider>
  );
}

async function lerCssDoTemaDaExtensao(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
): Promise<string | null> {
  try {
    const temaTrace = await admin
      .from("organization_extensions")
      .select(
        "configuration," +
          "extension_installations!organization_extensions_installation_id_fkey(" +
          "extension_artifacts!extension_installations_artifact_id_fkey(manifest))",
      )
      .eq("organization_id", orgId)
      .eq("enabled", true)
      .limit(50);
    if (temaTrace.error) return null;
    const linhas = (temaTrace.data ?? [])
      .map(rawThemeRow)
      .filter((linha): linha is NonNullable<typeof linha> => linha !== null);
    const temaEscolhido = applicableTheme(linhas);
    return temaEscolhido === null ? null : extensionThemeCss(temaEscolhido).css;
  } catch {
    return null;
  }
}
