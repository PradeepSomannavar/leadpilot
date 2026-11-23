/**
 * Análise → Meta Ads. O que a mídia paga está entregando, ao lado do resto da
 * análise, em vez de numa aba separada do Gerenciador de Anúncios.
 */
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { existeConexaoDeLeitura } from "@/lib/plataformas-de-anuncio/credenciais-de-leitura";
import { createAdminClient } from "@/lib/supabase/admin";

import { MetaAdsClient } from "./_components/MetaAdsClient";

export const metadata = { title: "Meta Ads" };
export const dynamic = "force-dynamic";

export default async function MetaAdsPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    redirect("/403");
  }

  const admin = createAdminClient();
  const connection = await existeConexaoDeLeitura(admin, activeOrg.orgId, "meta_ads");

  const language = user.idioma;
  const t = (text: string) => traduzir(text, language);
  // Anyone who CANNOT connect should not see "go to Settings": that page requires
  // `admin`, and sending a manager to a page that returns 403 is worse than …
  const canConnect = (user.is_platform_admin && !user.support) || ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin;

  return (
    /* Clearly scoped surface: same scope as Performance, its neighbor in the menu. */
    <div
      data-superficie="clara"
      className="-m-4 flex min-h-[calc(100%+2rem)] flex-col gap-6 bg-bg p-4 text-text sm:-m-6 sm:min-h-[calc(100%+3rem)] sm:p-6"
    >
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Meta Ads")}</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          {t(
            "The performance of the campaigns bringing people here. The numbers come straight from the platform the moment you click Refresh — nothing is stored here.",
          )}
        </p>
      </header>

      {connection.conectada ? (
        <MetaAdsClient contaPadrao={connection.contaPadrao} idioma={language} />
      ) : (
        <div className="rounded-md border p-6 text-sm">
          <p className="font-medium">{t("No ad account connected.")}</p>
          <p className="mt-1 text-muted-foreground">
            {canConnect
              ? t(
                  "Connect an access token with ad read permission to see campaigns here.",
                )
              : t(
                  "Ask your organization's admin to connect the ad account in Settings.",
                )}
          </p>
          {canConnect && (
            <a
              className="mt-4 inline-block rounded-md border px-4 py-2 font-medium underline-offset-2 hover:bg-muted"
              href="/app/settings/meta-ads"
            >
              {t("Connect ad account")}
            </a>
          )}
        </div>
      )}
    </div>
  );
}
