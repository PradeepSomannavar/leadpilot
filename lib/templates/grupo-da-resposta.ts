import type { createClient } from "@/lib/supabase/server";

export async function grupoDaOrganizacao(
  db: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  groupId: string | null | undefined,
): Promise<boolean> {
  if (groupId === null || groupId === undefined) return true;
  const { data, error } = await db
    .from("message_template_groups")
    .select("id")
    .eq("id", groupId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new Error("Error checking the quick reply's group.");
  return data !== null;
}
