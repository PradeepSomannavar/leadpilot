import {
  ROLE_RANK,
  canWriteAsPlatformAdmin,
  type ActiveOrg,
  type AuthUser,
} from "@/lib/auth/types";


export function canManageCompany(
  authUser: Pick<AuthUser, "is_platform_admin" | "platform_admin_scope" | "support">,
  activeOrg: ActiveOrg,
): boolean {
  if (canWriteAsPlatformAdmin(authUser) && !authUser.support) return true;
  return ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin;
}
