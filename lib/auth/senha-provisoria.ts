import type { AuthUser } from "@/lib/auth/types";

/**
 * "Esta pessoa entrou com a senha que quem administra definiu" — o sinal que
 * obriga a troca no primeiro acesso (#3876).
 */

/** O código que o cliente usa para reconhecer a recusa e levar à tela de troca. */
export const CODIGO_SENHA_PROVISORIA = "password_change_required";

/** A frase que acompanha a recusa (traduzida por quem chama). */
export const MENSAGEM_SENHA_PROVISORIA =
  "Your password was set by whoever manages the company. Change it to continue.";

/** A pessoa deve trocar a senha ANTES de usar o produto? */
export function senhaProvisoriaPendente(
  user: Pick<AuthUser, "support" | "organizations">,
): boolean {
  return organizacoesComSenhaProvisoria(user).length > 0;
}

/** Qualquer organização ativa com a marca — o que a tela de troca consulta. */
export function organizacoesComSenhaProvisoria(
  user: Pick<AuthUser, "support" | "organizations">,
): string[] {
  if (user.support) return [];
  return (user.organizations ?? [])
    .filter((o) => o.senha_provisoria === true)
    .map((o) => o.organization_id);
}
