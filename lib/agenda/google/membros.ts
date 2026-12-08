import type { createAdminClient } from "@/lib/supabase/admin";

export async function onlyFromActiveMembers<T extends { organization_id: string; user_id: string }>(
  admin: ReturnType<typeof createAdminClient>,
  rows: readonly T[],
): Promise<T[]> {
  if (rows.length === 0) return [];

  const orgs = [...new Set(rows.map((l) => l.organization_id))];
  const users = [...new Set(rows.map((l) => l.user_id))];
  const { data, error } = await admin
    .from("user_organizations")
    .select("organization_id, user_id, revoked_at")
    .in("organization_id", orgs)
    .in("user_id", users);

  if (error || !data) return [];

  const active = new Set(
    (data as { organization_id: string; user_id: string; revoked_at: string | null }[])
      .filter((v) => v.revoked_at === null)
      .map((v) => `${v.organization_id}:${v.user_id}`),
  );
  return rows.filter((l) => active.has(`${l.organization_id}:${l.user_id}`));
}
