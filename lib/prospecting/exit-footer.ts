import { OPT_OUT_WORDS, normalizeText } from "@/lib/opt-out/detection";


const WORD_BY_LANGUAGE: Record<string, string> = {
  pt: "PARAR",
  es: "BAJA",
  en: "STOP",
};

const TEXT_BY_LANGUAGE: Record<string, (word: string) => string> = {
  pt: (p) => `If you don't want to receive any more messages, reply ${p}.`,
  es: (p) => `If you don't want to receive any more messages, reply ${p}.`,
  en: (p) => `If you'd rather not receive these messages, reply ${p}.`,
};

function root(locale: string | null | undefined): string {
  const r = (locale ?? "").toLowerCase().split(/[-_]/)[0] ?? "";
  return r in TEXT_BY_LANGUAGE ? r : "pt";
}

export function optOutWord(locale?: string | null): string {
  const language = root(locale);
  const wordLocal = WORD_BY_LANGUAGE[language] ?? "PARAR";
  if (!OPT_OUT_WORDS.has(wordLocal.toLowerCase())) {
    throw new Error(
      `The opt-out word "${wordLocal}" isn't recognized by lib/opt-out/deteccao.ts. Offering an opt-out the detector doesn't understand makes the person ask to leave and keep receiving messages.`,
    );
  }
  return wordLocal;
}

export function optOutFooter(locale?: string | null): string {
  const languageLocal = root(locale);
  const mounts = TEXT_BY_LANGUAGE[languageLocal] ?? TEXT_BY_LANGUAGE.pt!;
  return mounts(optOutWord(locale));
}


export const MAX_OPT_OUT_TEXT_LENGTH = 160;

export type OptOutTextProblem = "longo" | "link" | "sem_palavra";

const LINK_IN_TEXT = /(?:https?:\/\/|www\.|\b[\w-]+\.(?:com|com\.br|net|org|io|app|link)\b)/iu;

function containsWord(text: string, wordLocal2: string): boolean {
  return new RegExp(`\\b${normalizeText(wordLocal2)}\\b`, "u").test(normalizeText(text));
}

export function containsOptOutWord(text: string, locale?: string | null): boolean {
  return containsWord(text, optOutWord(locale));
}

export function containsAnyOptOutWord(text: string): boolean {
  return Object.values(WORD_BY_LANGUAGE).some((wordLocal3) => containsWord(text, wordLocal3));
}

function problemInText(text: string, hasWord: boolean): OptOutTextProblem | null {
  if (text.length > MAX_OPT_OUT_TEXT_LENGTH) return "longo";
  if (LINK_IN_TEXT.test(text)) return "link";
  if (!hasWord) return "sem_palavra";
  return null;
}

export function optOutTextProblem(
  text: string | null | undefined,
): OptOutTextProblem | null {
  const own = (text ?? "").trim();
  if (own === "") return null;
  return problemInText(own, containsAnyOptOutWord(own));
}

export function optOutTextProblemInLanguage(
  text: string | null | undefined,
  locale?: string | null,
): OptOutTextProblem | null {
  const ownLocal = (text ?? "").trim();
  if (ownLocal === "") return null;
  return problemInText(ownLocal, containsOptOutWord(ownLocal, locale));
}

export function effectiveOptOutText(
  configured?: string | null,
  locale?: string | null,
): string {
  const ownLocal2 = (configured ?? "").trim();
  if (ownLocal2 === "" || optOutTextProblemInLanguage(ownLocal2, locale) !== null) {
    return optOutFooter(locale);
  }
  return ownLocal2;
}

export function withOptOut(
  text: string,
  locale?: string | null,
  textOfCampaign?: string | null,
): string {
  const body = text.trimEnd();
  if (hasOptOut(body, locale, textOfCampaign)) return body;
  return `${body}\n\n${effectiveOptOutText(textOfCampaign, locale)}`;
}

export function hasOptOut(
  text: string,
  locale?: string | null,
  textOfCampaignLocal?: string | null,
): boolean {
  return text
    .trimEnd()
    .toLowerCase()
    .endsWith(effectiveOptOutText(textOfCampaignLocal, locale).toLowerCase());
}

export function hasSavedOptOut(
  text: string,
  locale?: string | null,
  textOfCampaignLocal2?: string | null,
): boolean {
  if (hasOptOut(text, locale, textOfCampaignLocal2)) return true;
  if (effectiveOptOutText(textOfCampaignLocal2, locale) !== optOutFooter(locale)) return false;

  const languageLocal2 = root(locale);
  const legacy = languageLocal2 === "pt"
    ? "Se não quiser mais receber mensagens, responda PARAR."
    : languageLocal2 === "es"
      ? "Si no quieres recibir más mensajes, responde BAJA."
      : null;
  return legacy !== null && text.trimEnd().toLowerCase().endsWith(legacy.toLowerCase());
}
