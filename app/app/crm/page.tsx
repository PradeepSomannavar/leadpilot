import type { Metadata } from "next";
import { NavHub } from "@/components/shell/NavHub";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { loadCrmExtensions } from "@/lib/extensions/service";
import { logger } from "@/lib/logger";
import type { ExtensionGuideView } from "@/lib/extensions/view";
import { translate } from "@/lib/i18n/dicionario";
import { enabledModules } from "@/lib/installation/modules";
import { organizationCapabilities } from "@/lib/organization/capabilities";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "CRM" };

/** CRM hub. */
export default async function CrmHubPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  const language = user.idioma;
  let extensionGuides: ExtensionGuideView[] = [];
  let extensionsUnavailable = false;

  if (activeOrg) {
    try {
      extensionGuides = await loadCrmExtensions(activeOrg.orgId);
    } catch (error) {
      // The hub remains useful without extensions, but a failure must be distinguishable
      // from a legitimately empty list.
      const code = (error as { code?: unknown } | null)?.code;
      logger.warn("[crm] hub aberto sem as orientações das extensões", {
        organization_id: activeOrg.orgId,
        error_code: typeof code === "string" ? code : null,
      });
      extensionsUnavailable = true;
    }
  }

  const enabledCapabilities = activeOrg
    ? await organizationCapabilities(createAdminClient(), activeOrg.orgId)
    : [];

  return (
    <NavHub
      group="crm"
      capacidadesLigadas={enabledCapabilities}
      isPlatformAdmin={user.is_platform_admin && !user.support}
      role={activeOrg?.role ?? null}
      interfaceSettings={activeOrg?.interface_settings}
      modulosLigados={await enabledModules(createAdminClient())}
      title={translate("CRM", language)}
      subtitle={translate(
        "Where the sale happens — and what you set up once to make it work.",
        language,
      )}
      locale={language}
      extensionGuides={extensionGuides}
      extensionsUnavailable={extensionsUnavailable}
    />
  );
}
