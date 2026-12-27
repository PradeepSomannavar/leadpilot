import { isServiceRoleConfigured } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export async function calendarOwners(
  organizationId: string,
): Promise<{ donos: string[]; erro: string | null }> {
  const client = isServiceRoleConfigured() ? createAdminClient() : await createClient();
  const { data, error } = await client
    .from("user_organizations")
    .select("user_id")
    .eq("organization_id", organizationId)
    .is("revoked_at", null);

  if (error) return { donos: [], erro: error.message };
  return { donos: (data ?? []).map((row) => row.user_id as string), erro: null };
}
