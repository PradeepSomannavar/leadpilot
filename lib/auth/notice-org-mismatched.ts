
import { toast } from "sonner";

import { ID_DO_AVISO_ORG_DIVERGENTE } from "@/lib/auth/tab-organization";
import { reloadTab } from "@/lib/auth/reload-tab";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

export interface OrganizationMismatchNotice {

  daAba?: string | null;

  daSessao?: string | null;

  traduzir?: (text: string) => string;

  idioma?: Idioma | null;
}

export function showOrganizationMismatchNotice(info: OrganizationMismatchNotice = {}): void {
  const language = info.idioma ?? "en";

  const warning = info.traduzir
    ? info.traduzir("This tab is on a different organization than the session. Reload?")
    : translate("This tab is on a different organization than the session. Reload?", language);
  const label = info.traduzir
    ? info.traduzir("Reload")
    : translate("Reload", language);


  const names = info.daAba && info.daSessao ? ` (${info.daAba} → ${info.daSessao})` : "";
  toast.warning(`${warning}${names}`, {
    id: ID_DO_AVISO_ORG_DIVERGENTE,

    duration: Number.POSITIVE_INFINITY,
    action: { label: label, onClick: () => reloadTab() },
  });
}
