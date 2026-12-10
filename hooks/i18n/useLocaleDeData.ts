"use client";
import { useMemo } from "react";

import { localeDeData, tagDeIdioma } from "@/lib/i18n/dates";
import { useIdioma } from "@/lib/i18n/LanguageProvider";
import type { Locale } from "date-fns";

export function useDateLocale(): Locale {
  const language = useIdioma();
  return useMemo(() => localeDeData(language), [language]);
}

export function useLanguageTag(): string {
  const language = useIdioma();
  return useMemo(() => tagDeIdioma(language), [language]);
}
