
import { ApiErrorCodes } from "@/lib/api/errors";
import type { Idioma } from "@/lib/i18n/idiomas";


export const HEADER_ORG_DA_ABA = "X-Org-Da-Aba";


export const CODIGO_ORG_DIVERGENTE = ApiErrorCodes.org_divergente;


export const ID_DO_AVISO_ORG_DIVERGENTE = "org-divergente";


export interface OrgDaAba {
  orgId: string;
  nome: string | null;
  idioma: Idioma | null;
}


let currentTabOrg: OrgDaAba | null = null;

export function definirOrgDaAba(org: OrgDaAba | null): void {
  currentTabOrg = org;
}

export function orgDaAba(): OrgDaAba | null {
  return currentTabOrg;
}
