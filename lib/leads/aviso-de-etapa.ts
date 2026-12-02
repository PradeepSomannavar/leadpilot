
import { traduzir } from "@/lib/i18n/dicionario";
import { IDIOMAS, type Idioma } from "@/lib/i18n/idiomas";


const START_OF_TITLE = "Deal entered";

export function tituloDoAvisoDeEtapa(stage: string, language: Idioma): string {
  return `${traduzir(START_OF_TITLE, language)} «${stage}»`;
}

export function corpoDoAvisoDeEtapa(language: Idioma): string {
  return traduzir(
    "Open the deal to take the next step. This alert was requested in the stage settings.",
    language,
  );
}


export function ehAvisoDeEtapa(notice: {
  kind: string;
  ref_kind: string | null;
  title?: string | null;
}): boolean {
  if (notice.kind !== "other" || notice.ref_kind !== "lead") return false;
  const title = notice.title ?? "";
  return IDIOMAS.some((language) => title.startsWith(`${traduzir(START_OF_TITLE, language)} «`));
}
