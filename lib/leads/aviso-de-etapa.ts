/** O texto do aviso de etapa (`crm_stages.avisar_na_central`, migration 0440). */
import { traduzir } from "@/lib/i18n/dicionario";
import { IDIOMAS, type Idioma } from "@/lib/i18n/idiomas";

/** A chave do dicionário do começo do título. */
const INICIO_DO_TITULO = "Deal entered";

export function tituloDoAvisoDeEtapa(etapa: string, idioma: Idioma): string {
  return `${traduzir(INICIO_DO_TITULO, idioma)} «${etapa}»`;
}

export function corpoDoAvisoDeEtapa(idioma: Idioma): string {
  return traduzir(
    "Open the deal to take the next step. This alert was requested in the stage settings.",
    idioma,
  );
}

/** É o aviso de etapa? Pelo KIND, pela REFERÊNCIA e pelo COMEÇO do título. */
export function ehAvisoDeEtapa(aviso: {
  kind: string;
  ref_kind: string | null;
  title?: string | null;
}): boolean {
  if (aviso.kind !== "other" || aviso.ref_kind !== "lead") return false;
  const titulo = aviso.title ?? "";
  return IDIOMAS.some((idioma) => titulo.startsWith(`${traduzir(INICIO_DO_TITULO, idioma)} «`));
}
