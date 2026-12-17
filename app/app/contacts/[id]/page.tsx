import { notFound, redirect } from "next/navigation";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { isModuleEnabled } from "@/lib/installation/modules";
import { entityDashboards } from "@/lib/modules/data/dashboards";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { ContactDetailClient } from "./_client";

export const dynamic = "force-dynamic";

export default async function ContactDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  const { id } = await params;
  const supabase = await createClient();
  // Filter the ACTIVE org, not just RLS: for members of two organizations, the
  // policy permits both, and the screen would open a contact from the org that is not …
  const { data: contact } = await supabase
    .from("contacts")
    .select("id, organization_id")
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!contact) notFound();
  // Resolved on the server: the module-panel list needs no public route of its own, and the
  // function never throws — contact records are a CORE journey independent of extensions (nn.1). …
  const modulePanels = await entityDashboards("contato", activeOrg.orgId);
  // Optional `mcp_por_agente` module (doc 252): when disabled, the contact's access
  // list for external MCP servers is absent from the LGPD tab.
  const mcpAccessEnabled = await isModuleEnabled(createAdminClient(), "mcp_por_agente");
  // Optional `crm_b2b` module (doc 68, issue #3198): when disabled, the record gets
  // no "Pessoa" card and calls no company/people route.
  const b2b = await isModuleEnabled(createAdminClient(), "crm_b2b");
  return (
    <ContactDetailClient
      contactId={id}
      paineisDeModulo={modulePanels}
      acessosMcp={mcpAccessEnabled}
      b2b={b2b}
    />
  );
}
