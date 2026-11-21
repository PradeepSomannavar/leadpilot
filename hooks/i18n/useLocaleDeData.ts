"use client";
/** O `Locale` do date-fns para o idioma em vigor nesta sessão. */
import { useMemo } from "react";

import { localeDeData, tagDeIdioma } from "@/lib/i18n/datas";
import { useIdioma } from "@/lib/i18n/IdiomaProvider";
import type { Locale } from "date-fns";

export function useLocaleDeData(): Locale {
  const idioma = useIdioma();
  return useMemo(() => localeDeData(idioma), [idioma]);
}

/** A etiqueta BCP-47 para `toLocaleDateString` e amigos. */
export function useTagDeIdioma(): string {
  const idioma = useIdioma();
  return useMemo(() => tagDeIdioma(idioma), [idioma]);
}
