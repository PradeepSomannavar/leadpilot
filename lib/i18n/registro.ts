

export type LanguageLevel = "em_construcao" | "telas_principais" | "completo";

export interface RegisteredLanguage {
  /** O que se grava em `user_metadata.locale` e `organizations.locale`. */
  readonly codigo: string;

  readonly nomeNativo: string;

  readonly rotuloCurto: string;

  readonly tagBcp47: string;

  readonly subtagsDoNavegador: readonly string[];
  readonly nivel: LanguageLevel;

  readonly mantenedor: string | null;
}

export const LANGUAGE_REGISTRY = [
  {
    codigo: "en",
    nomeNativo: "English",
    rotuloCurto: "EN",


    tagBcp47: "en",
    subtagsDoNavegador: ["en"],


    nivel: "completo",
    mantenedor: "LeadPilot",
  },
] as const satisfies readonly RegisteredLanguage[];

export type RegistryLanguage = (typeof LANGUAGE_REGISTRY)[number];


export type VisibleLanguage = Extract<RegistryLanguage, { nivel: "telas_principais" | "completo" }>;


export function isLevelVisibleToUsers(level: LanguageLevel): boolean {
  return level !== "em_construcao";
}

function isVisible(idioma: RegistryLanguage): idioma is VisibleLanguage {
  return isLevelVisibleToUsers(idioma.nivel);
}


export const VISIBLE_LANGUAGES: readonly VisibleLanguage[] = LANGUAGE_REGISTRY.filter(isVisible);


export const LANGUAGES_IN_PROGRESS: readonly RegistryLanguage[] = LANGUAGE_REGISTRY.filter(
  (idioma) => !isLevelVisibleToUsers(idioma.nivel),
);


export function visibleLanguageByCode(codigo: VisibleLanguage["codigo"]): VisibleLanguage {
  return VISIBLE_LANGUAGES.find((idioma) => idioma.codigo === codigo) ?? LANGUAGE_REGISTRY[0];
}
