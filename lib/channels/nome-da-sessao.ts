/** O nome da sessão que o CRM manda para o WAHA, num lugar só. */

/** Teto do `name` de sessão no WAHA (`@MaxLength(54)`). */
export const TETO_NOME_DE_SESSAO_WAHA = 54;

/** O `@Matches` do mesmo DTO. Um nome fora dele toma o mesmo 400. */
const PADRAO_NOME_DE_SESSAO_WAHA = /^[a-zA-Z0-9_-]+$/;

/** Formato curto e estável da sessão — o mesmo que o onboarding sempre usou. */
export function nomeCurtoDaSessao(organizationId: string): string {
  return `org_${organizationId.slice(0, 8)}`;
}

/** O nome cabe no que o WAHA aceita? Falso = não pode chegar ao transporte. */
export function nomeDaSessaoCabeNoWaha(nome: string): boolean {
  return nome.length <= TETO_NOME_DE_SESSAO_WAHA && PADRAO_NOME_DE_SESSAO_WAHA.test(nome);
}

/** O mesmo formato que a 0232 passou a gerar no banco: `org_<8>_<32>` = 45. */
export function nomeDaSessaoNovo(organizationId: string, unico = crypto.randomUUID()): string {
  return `org_${organizationId.replaceAll("-", "").slice(0, 8)}_${unico.replaceAll("-", "")}`;
}

/**
 * Renomear este canal é seguro? É a condição EXATA do backfill da 0232 —
 * `phone_number is null and status <> 'WORKING'` — e a igualdade não é …
 */
export function podeRenomearSessaoDoWaha(
  canal: { phone_number?: string | null; status?: string | null },
): boolean {
  return (canal.phone_number ?? null) === null && canal.status !== "WORKING";
}
