import { PALAVRAS_DE_OPT_OUT, normalizarTexto } from "@/lib/opt-out/deteccao";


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

export function palavraDeSaida(locale?: string | null): string {
  const language = root(locale);
  const wordLocal = WORD_BY_LANGUAGE[language] ?? "PARAR";
  if (!PALAVRAS_DE_OPT_OUT.has(wordLocal.toLowerCase())) {
    throw new Error(
      `The opt-out word "${wordLocal}" isn't recognized by lib/opt-out/deteccao.ts. Offering an opt-out the detector doesn't understand makes the person ask to leave and keep receiving messages.`,
    );
  }
  return wordLocal;
}

export function rodapeDeSaida(locale?: string | null): string {
  const languageLocal = root(locale);
  const mounts = TEXT_BY_LANGUAGE[languageLocal] ?? TEXT_BY_LANGUAGE.pt!;
  return mounts(palavraDeSaida(locale));
}


export const TAMANHO_MAXIMO_DO_TEXTO_DA_SAIDA = 160;

export type ProblemaDoTextoDaSaida = "longo" | "link" | "sem_palavra";

const LINK_IN_TEXT = /(?:https?:\/\/|www\.|\b[\w-]+\.(?:com|com\.br|net|org|io|app|link)\b)/iu;

function containsWord(text: string, wordLocal2: string): boolean {
  return new RegExp(`\\b${normalizarTexto(wordLocal2)}\\b`, "u").test(normalizarTexto(text));
}

export function contemPalavraDeSaida(text: string, locale?: string | null): boolean {
  return containsWord(text, palavraDeSaida(locale));
}

export function contemAlgumaPalavraDeSaida(text: string): boolean {
  return Object.values(WORD_BY_LANGUAGE).some((wordLocal3) => containsWord(text, wordLocal3));
}

function problemInText(text: string, hasWord: boolean): ProblemaDoTextoDaSaida | null {
  if (text.length > TAMANHO_MAXIMO_DO_TEXTO_DA_SAIDA) return "longo";
  if (LINK_IN_TEXT.test(text)) return "link";
  if (!hasWord) return "sem_palavra";
  return null;
}

export function problemaNoTextoDaSaida(
  text: string | null | undefined,
): ProblemaDoTextoDaSaida | null {
  const own = (text ?? "").trim();
  if (own === "") return null;
  return problemInText(own, contemAlgumaPalavraDeSaida(own));
}

export function problemaNoTextoDaSaidaNoIdioma(
  text: string | null | undefined,
  locale?: string | null,
): ProblemaDoTextoDaSaida | null {
  const ownLocal = (text ?? "").trim();
  if (ownLocal === "") return null;
  return problemInText(ownLocal, contemPalavraDeSaida(ownLocal, locale));
}

export function textoDaSaidaEfetivo(
  configured?: string | null,
  locale?: string | null,
): string {
  const ownLocal2 = (configured ?? "").trim();
  if (ownLocal2 === "" || problemaNoTextoDaSaidaNoIdioma(ownLocal2, locale) !== null) {
    return rodapeDeSaida(locale);
  }
  return ownLocal2;
}

export function comSaida(
  text: string,
  locale?: string | null,
  textOfCampaign?: string | null,
): string {
  const body = text.trimEnd();
  if (temSaida(body, locale, textOfCampaign)) return body;
  return `${body}\n\n${textoDaSaidaEfetivo(textOfCampaign, locale)}`;
}

export function temSaida(
  text: string,
  locale?: string | null,
  textOfCampaignLocal?: string | null,
): boolean {
  return text
    .trimEnd()
    .toLowerCase()
    .endsWith(textoDaSaidaEfetivo(textOfCampaignLocal, locale).toLowerCase());
}

export function temSaidaGravada(
  text: string,
  locale?: string | null,
  textOfCampaignLocal2?: string | null,
): boolean {
  if (temSaida(text, locale, textOfCampaignLocal2)) return true;
  if (textoDaSaidaEfetivo(textOfCampaignLocal2, locale) !== rodapeDeSaida(locale)) return false;

  const languageLocal2 = root(locale);
  const legacy = languageLocal2 === "pt"
    ? "Se não quiser mais receber mensagens, responda PARAR."
    : languageLocal2 === "es"
      ? "Si no quieres recibir más mensajes, responde BAJA."
      : null;
  return legacy !== null && text.trimEnd().toLowerCase().endsWith(legacy.toLowerCase());
}
