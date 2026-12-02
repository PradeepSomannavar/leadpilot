"use client";
import { useMemo } from "react";

import { localeDeData, tagDeIdioma } from "@/lib/i18n/datas";
import { useIdioma } from "@/lib/i18n/IdiomaProvider";
import type { Locale } from "date-fns";

export function useLocaleDeData(): Locale {
  const language = useIdioma();
  return useMemo(() => localeDeData(language), [language]);
}

export function useTagDeIdioma(): string {
  const language = useIdioma();
  return useMemo(() => tagDeIdioma(language), [language]);
}
