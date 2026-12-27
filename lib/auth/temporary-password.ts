import type { AuthUser } from "@/lib/auth/types";




export const CODIGO_SENHA_PROVISORIA = "password_change_required";


export const TEMPORARY_PASSWORD_MESSAGE =
  "Your password was set by whoever manages the company. Change it to continue.";


export function hasPendingTemporaryPassword(
  user: Pick<AuthUser, "support" | "organizations">,
): boolean {
  return organizationsWithTemporaryPassword(user).length > 0;
}


export function organizationsWithTemporaryPassword(
  user: Pick<AuthUser, "support" | "organizations">,
): string[] {
  if (user.support) return [];
  return (user.organizations ?? [])
    .filter((o) => o.senha_provisoria === true)
    .map((o) => o.organization_id);
}
