
import { ApiErrorCodes } from "@/lib/api/errors";
import type { Idioma } from "@/lib/i18n/idiomas";


export const TAB_ORG_HEADER = "X-Org-Da-Aba";


export const CODIGO_ORG_DIVERGENTE = ApiErrorCodes.org_divergente;


export const ORG_MISMATCH_NOTICE_ID = "org-divergente";


export interface TabOrganization {
  orgId: string;
  nome: string | null;
  idioma: Idioma | null;
}


let currentTabOrg: TabOrganization | null = null;

export function setTabOrganization(org: TabOrganization | null): void {
  currentTabOrg = org;
}

export function tabOrganization(): TabOrganization | null {
  return currentTabOrg;
}
