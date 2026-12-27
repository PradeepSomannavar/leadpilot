import { loadAuthUser, activeOrganizationWithoutGate } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";

export async function isActingWithPlatformAuthority(): Promise<boolean> {
  const user = await loadAuthUser();
  if (!user?.is_platform_admin || user.support) return false;
  const org = await activeOrganizationWithoutGate(user);
  return !org || ROLE_RANK[org.role] < ROLE_RANK.admin;
}
