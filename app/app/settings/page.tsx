import Link from "next/link";
import { NAV_CATALOG } from "@/lib/navigation/catalogo";
import type { Metadata } from "next";
import { NavHub } from "@/components/shell/NavHub";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { translate } from "@/lib/i18n/dicionario";
import { enabledModules } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Settings" };

/** Hub de Organização. */
export default async function SettingsHubPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  const idioma = user.idioma;

  const ligados = await enabledModules(createAdminClient());
  const agencia =
    ligados.includes("agencias") &&
    activeOrg &&
    !user.support &&
    (user.agency_org_ids ?? []).includes(activeOrg.orgId);
  const porta = NAV_CATALOG.find((d) => d.href === "/app/settings/organizacoes")!;
  return (
    <>
      {agencia && (
        <Link className="mx-6 mt-6 block rounded-lg border p-6" href={porta.href}>
          <h2 className="font-semibold">{translate(porta.label, idioma)}</h2>
          <p className="text-sm text-muted-foreground">{translate(porta.description, idioma)}</p>
        </Link>
      )}
      <NavHub
        group="organizacao"
        isPlatformAdmin={user.is_platform_admin && !user.support}
        role={activeOrg?.role ?? null}
        interfaceSettings={activeOrg?.interface_settings}
        // A porta do banco externo mora neste hub, e só existe com o módulo ligado.
        modulosLigados={ligados}
        title={translate("Settings", idioma)}
        subtitle={translate("Your account, your company's data, and who has access to what.", idioma)}
        locale={idioma}
      />
    </>
  );
}
