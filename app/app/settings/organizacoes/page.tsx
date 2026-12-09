import { notFound, redirect } from "next/navigation";
import { SubpageHeader } from "@/components/settings/CabecalhoDaSubTela";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { AgencyClients } from "./_client";
export default async function AgencyOrganizationsPage() {
  // Doc 321: módulo desligado, a tela não existe — a mesma resposta das rotas.
  if (!(await isModuleEnabled(createAdminClient(), "agencias"))) notFound();
  const user = await requireAuth();
  const org = await resolveActiveOrg(user);
  if (!org || user.support || !(user.agency_org_ids ?? []).includes(org.orgId))
    redirect("/app/settings");
  return (
    <>
      <div className="px-6 pt-6">
        <SubpageHeader idioma={user.idioma} />
      </div>
      <AgencyClients />
    </>
  );
}
