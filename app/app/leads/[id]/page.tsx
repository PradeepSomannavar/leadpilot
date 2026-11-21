/** A URL ESTÁVEL DE UM LEAD. */
import { notFound, redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function LeadPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) notFound();

  const { id } = await params;

  const supabase = await createClient();
  // A RLS enxerga TODAS as organizações do usuário (`fn_user_org_ids()`), então
  // sem este filtro um link para lead de outra org redirecionava para o funil de …
  const { data: lead } = await supabase
    .from("crm_leads")
    .select("id, pipeline_id")
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .maybeSingle();

  if (!lead?.pipeline_id) notFound();
  redirect(`/app/pipelines/${lead.pipeline_id}?lead=${lead.id}`);
}
