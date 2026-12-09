import type { Metadata } from "next";
import { NavHub } from "@/components/shell/NavHub";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { translate } from "@/lib/i18n/dicionario";
import { enabledModules } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Analytics" };

/** Hub da Análise. */
export default async function AnalyticsHubPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  const idioma = user.idioma;

  return (
    <NavHub
      group="analise"
      isPlatformAdmin={user.is_platform_admin && !user.support}
      role={activeOrg?.role ?? null}
      interfaceSettings={activeOrg?.interface_settings}
      modulosLigados={await enabledModules(createAdminClient())}
      title={translate("Analytics", idioma)}
      subtitle={translate(
        "How the business did in the period — and the history for when someone asks why.",
        idioma,
      )}
      locale={idioma}
    />
  );
}
