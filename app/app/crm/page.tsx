import type { Metadata } from "next";
import { NavHub } from "@/components/shell/NavHub";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { loadCrmExtensions } from "@/lib/extensions/service";
import { logger } from "@/lib/logger";
import type { ExtensionGuideView } from "@/lib/extensions/view";
import { traduzir } from "@/lib/i18n/dicionario";
import { modulosLigados } from "@/lib/instalacao/modulos";
import { capacidadesDaOrganizacao } from "@/lib/organizacao/capacidades";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "CRM" };

/** Hub do CRM. */
export default async function CrmHubPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  const idioma = user.idioma;
  let extensionGuides: ExtensionGuideView[] = [];
  let extensionsUnavailable = false;

  if (activeOrg) {
    try {
      extensionGuides = await loadCrmExtensions(activeOrg.orgId);
    } catch (error) {
      // O hub continua útil sem extensões, mas a falha precisa ser distinguível
      // de uma lista legitimamente vazia.
      const code = (error as { code?: unknown } | null)?.code;
      logger.warn("[crm] hub aberto sem as orientações das extensões", {
        organization_id: activeOrg.orgId,
        error_code: typeof code === "string" ? code : null,
      });
      extensionsUnavailable = true;
    }
  }

  const capacidadesLigadas = activeOrg
    ? await capacidadesDaOrganizacao(createAdminClient(), activeOrg.orgId)
    : [];

  return (
    <NavHub
      group="crm"
      capacidadesLigadas={capacidadesLigadas}
      isPlatformAdmin={user.is_platform_admin && !user.support}
      role={activeOrg?.role ?? null}
      interfaceSettings={activeOrg?.interface_settings}
      modulosLigados={await modulosLigados(createAdminClient())}
      title={traduzir("CRM", idioma)}
      subtitle={traduzir(
        "Where the sale happens — and what you set up once to make it work.",
        idioma,
      )}
      locale={idioma}
      extensionGuides={extensionGuides}
      extensionsUnavailable={extensionsUnavailable}
    />
  );
}
