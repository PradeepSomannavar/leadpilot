import type { AuthUser } from "@/lib/auth/types";




export const CODIGO_SENHA_PROVISORIA = "password_change_required";


export const MENSAGEM_SENHA_PROVISORIA =
  "Your password was set by whoever manages the company. Change it to continue.";


export function senhaProvisoriaPendente(
  user: Pick<AuthUser, "support" | "organizations">,
): boolean {
  return organizacoesComSenhaProvisoria(user).length > 0;
}


export function organizacoesComSenhaProvisoria(
  user: Pick<AuthUser, "support" | "organizations">,
): string[] {
  if (user.support) return [];
  return (user.organizations ?? [])
    .filter((o) => o.senha_provisoria === true)
    .map((o) => o.organization_id);
}
