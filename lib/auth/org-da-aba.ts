/**
 * ABA NUMA ORGANIZAÇÃO, SESSÃO (COOKIE) EM OUTRA — o vocabulário comum das duas
 * metades da #2335.
 */
import { ApiErrorCodes } from "@/lib/api/errors";
import type { Idioma } from "@/lib/i18n/idiomas";

/** Header enviado pelo `apiClient` em toda mutação. */
export const HEADER_ORG_DA_ABA = "X-Org-Da-Aba";

/** Código próprio da recusa — a tela o traduz no MESMO aviso da metade 1. */
export const CODIGO_ORG_DIVERGENTE = ApiErrorCodes.org_divergente;

/** Id do toast: leitura e escrita compartilham uma janela só na tela. */
export const ID_DO_AVISO_ORG_DIVERGENTE = "org-divergente";

/** O que esta aba acha que é — registrado pelo `AuthProvider` nas props. */
export interface OrgDaAba {
  orgId: string;
  nome: string | null;
  idioma: Idioma | null;
}

/**
 * Estado por DOCUMENTO (uma aba): é exatamente o que o cookie não guarda —
 * duas abas do mesmo navegador têm este valor DIFERENTE enquanto o …
 */
let orgDaAbaAtual: OrgDaAba | null = null;

export function definirOrgDaAba(org: OrgDaAba | null): void {
  orgDaAbaAtual = org;
}

export function orgDaAba(): OrgDaAba | null {
  return orgDaAbaAtual;
}
