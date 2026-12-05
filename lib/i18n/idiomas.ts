

import { VISIBLE_LANGUAGES, type VisibleLanguage } from "./registro";


export type Idioma = VisibleLanguage["codigo"];
export const IDIOMAS: readonly Idioma[] = VISIBLE_LANGUAGES.map((idioma) => idioma.codigo);

export const IDIOMA_PADRAO: Idioma = "en";


export function normalizeLanguage(raw: string | null | undefined): Idioma {
  return (IDIOMAS as readonly string[]).includes(raw ?? "")
    ? (raw as Idioma)
    : IDIOMA_PADRAO;
}


export function parseAcceptLanguage(header: string | null | undefined): Idioma | null {
  if (!header) return null;
  const candidates = header
    .split(",")
    .map((part) => {
      const [tagRaw, qRaw] = part.trim().split(";q=");
      const q = qRaw ? Number.parseFloat(qRaw) : 1;
      return { tag: tagRaw?.trim().toLowerCase() ?? "", q: Number.isFinite(q) ? q : 1 };
    })
    .filter((candidate) => candidate.tag.length > 0)
    .sort((a, b) => b.q - a.q);

  for (const { tag } of candidates) {
    const primary = tag.split("-")[0] ?? "";
    const served = VISIBLE_LANGUAGES.find((idioma) =>
      idioma.subtagsDoNavegador.some((subtag) => subtag === primary),
    );
    if (served) return served.codigo;
  }
  return null;
}


export function browserLanguage(languages: readonly string[]): Idioma {
  return parseAcceptLanguage(languages.join(",")) ?? IDIOMA_PADRAO;
}


export function textLanguage(tag: string | null | undefined): Idioma {
  return parseAcceptLanguage(tag) ?? IDIOMA_PADRAO;
}
