/**
 * Screen text resolution.
 *
 * LeadPilot is English-only: every `t("…")` in the code already holds the
 * English sentence, so `traduzir` returns it unchanged. The one exception is
 * text that still arrives in Portuguese — a phrase stored by an older version,
 * or a code value the English rewrite deliberately left alone. For those,
 * `lib/i18n/traducoes/en.json` (Portuguese → English) is the safety net, so the
 * screen shows English instead of Portuguese.
 *
 * Never throws and never returns empty: unknown text comes back as it is.
 */
import { entradaDoCatalogo } from "./catalogos";
import type { Idioma } from "./idiomas";

export function traduzir(texto: string, idioma: Idioma = "en"): string {
  return entradaDoCatalogo(idioma, texto) ?? texto;
}
