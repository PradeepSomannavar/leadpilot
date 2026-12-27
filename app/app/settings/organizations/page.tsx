import { notFound, redirect } from "next/navigation";
import { SubpageHeader } from "@/components/settings/SubScreenHeader";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";
import { AgencyClients } from "./_client";
export default async function AgencyOrganizationsPage() {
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
