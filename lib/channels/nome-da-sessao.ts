
export const TETO_NOME_DE_SESSAO_WAHA = 54;

const DEFAULT_NAME_OF_SESSION_WAHA = /^[a-zA-Z0-9_-]+$/;

export function nomeCurtoDaSessao(organizationId: string): string {
  return `org_${organizationId.slice(0, 8)}`;
}

export function nomeDaSessaoCabeNoWaha(name: string): boolean {
  return name.length <= TETO_NOME_DE_SESSAO_WAHA && DEFAULT_NAME_OF_SESSION_WAHA.test(name);
}

export function nomeDaSessaoNovo(organizationId: string, unique = crypto.randomUUID()): string {
  return `org_${organizationId.replaceAll("-", "").slice(0, 8)}_${unique.replaceAll("-", "")}`;
}

export function podeRenomearSessaoDoWaha(
  canal: { phone_number?: string | null; status?: string | null },
): boolean {
  return (canal.phone_number ?? null) === null && canal.status !== "WORKING";
}
