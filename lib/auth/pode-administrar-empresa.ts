import {
  ROLE_RANK,
  escreveComoPlatformAdmin,
  type ActiveOrg,
  type AuthUser,
} from "@/lib/auth/types";

/** Resposta ÚNICA para "este usuário pode escrever nesta empresa?". */
export function podeAdministrarEmpresa(
  authUser: Pick<AuthUser, "is_platform_admin" | "platform_admin_scope" | "support">,
  activeOrg: ActiveOrg,
): boolean {
  if (escreveComoPlatformAdmin(authUser) && !authUser.support) return true;
  return ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin;
}
