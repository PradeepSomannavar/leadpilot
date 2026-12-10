
import { offeredCountries } from "@/lib/legal/country-profile";
import { normalizeLanguage, parseAcceptLanguage, type Idioma } from "@/lib/i18n/idiomas";
import { SUPPORTED_CURRENCIES, type SupportedCurrency } from "@/lib/money";
import { OFFERED_TIME_ZONES, validTimeZone } from "@/lib/time/time-zones";

/** As pistas que o cadastro tem de quem está chegando. Todas não confiáveis. */
export interface SignupHints {

  idioma?: string | null;

  fuso?: string | null;

  acceptLanguage?: string | null;
}


export interface NewCompanyProfile {
  locale: Idioma;
  timezone?: string;
  currency?: SupportedCurrency;
  country?: string;
}


const TIMEZONE_COUNTRY: Record<string, string> = {
  "America/Asuncion": "PY",
  "America/Argentina/Buenos_Aires": "AR",
  "America/Montevideo": "UY",
  "America/Santiago": "CL",
  "America/La_Paz": "BO",
  "America/Lima": "PE",
  "America/Bogota": "CO",
  "America/Guayaquil": "EC",
  "America/Mexico_City": "MX",
  "Africa/Luanda": "AO",
  "Europe/Lisbon": "PT",
  "Europe/Madrid": "ES",
  "Europe/Rome": "IT",
  "America/New_York": "US",
  "America/Los_Angeles": "US",
};


const COUNTRY_TIMEZONE: Record<string, string> = {
  PY: "America/Asuncion",
  AR: "America/Argentina/Buenos_Aires",
  UY: "America/Montevideo",
  CL: "America/Santiago",
  BO: "America/La_Paz",
  PE: "America/Lima",
  CO: "America/Bogota",
  EC: "America/Guayaquil",
  MX: "America/Mexico_City",
  AO: "Africa/Luanda",
  PT: "Europe/Lisbon",
  ES: "Europe/Madrid",
  IT: "Europe/Rome",
};


const COUNTRY_CURRENCY: Record<string, SupportedCurrency> = {
  MX: "MXN",
  EC: "USD",
  US: "USD",
  AO: "AOA",
  PT: "EUR",
  ES: "EUR",
  IT: "EUR",
};


function acceptLanguageRegion(header: string | null | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(",")) {
    const tag = part.trim().split(";")[0]?.trim() ?? "";
    const region = tag.split("-")[1];
    if (region && /^[A-Za-z]{2}$/.test(region)) return region.toUpperCase();
  }
  return null;
}

export function newCompanyProfile(clues: SignupHints): NewCompanyProfile {

  const fromScreen = signupHintsToStore({ idioma: clues.idioma }).idioma ?? null;
  const locale = normalizeLanguage(fromScreen ?? parseAcceptLanguage(clues.acceptLanguage));


  const rawTimezone = clues.fuso?.trim() ?? "";


  const browserTimezone =
    rawTimezone !== "" && validTimeZone(rawTimezone) && OFFERED_TIME_ZONES.some((f) => f.codigo === rawTimezone)
      ? rawTimezone
      : null;

  const countryLocal =
    (browserTimezone ? TIMEZONE_COUNTRY[browserTimezone] : undefined) ??
    acceptLanguageRegion(clues.acceptLanguage) ??
    null;

  const timezone = browserTimezone ?? (countryLocal ? COUNTRY_TIMEZONE[countryLocal] : undefined);
  const currencyLocal = countryLocal ? COUNTRY_CURRENCY[countryLocal] : undefined;
  const currency = currencyLocal && (SUPPORTED_CURRENCIES as readonly string[]).includes(currencyLocal) ? currencyLocal : undefined;
  const country = countryLocal && offeredCountries().some((p) => p.codigo === countryLocal) ? countryLocal : undefined;

  return {
    locale,
    ...(timezone ? { timezone } : {}),
    ...(currency ? { currency } : {}),
    ...(country ? { country } : {}),
  };
}


export const CHAVE_IDIOMA_DO_CADASTRO = "idioma_do_cadastro";
export const CHAVE_FUSO_DO_CADASTRO = "fuso_do_cadastro";


export function signupHintsToStore(raw: { idioma?: unknown; fuso?: unknown }): {
  idioma?: Idioma;
  fuso?: string;
} {
  const language =
    typeof raw.idioma === "string" && normalizeLanguage(raw.idioma) === raw.idioma
      ? (raw.idioma as Idioma)
      : undefined;
  const timezone =
    typeof raw.fuso === "string" && raw.fuso.length <= 64 && validTimeZone(raw.fuso) ? raw.fuso : undefined;
  return { ...(language ? { idioma: language } : {}), ...(timezone ? { fuso: timezone } : {}) };
}
