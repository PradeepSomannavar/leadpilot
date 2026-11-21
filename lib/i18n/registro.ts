/** O REGISTRO DE IDIOMAS — o único lugar onde um idioma existe. */

export type NivelDeIdioma = "em_construcao" | "telas_principais" | "completo";

export interface IdiomaRegistrado {
  /** O que se grava em `user_metadata.locale` e `organizations.locale`. */
  readonly codigo: string;
  /** Cada língua no nome dela própria: é assim que se reconhece a sua numa lista que você não sabe ler. */
  readonly nomeNativo: string;
  /** O que cabe no botão do topo, no espaço de um ícone. */
  readonly rotuloCurto: string;
  /** Para `Intl` e `toLocale*String`. */
  readonly tagBcp47: string;
  /** As subtags primárias do `Accept-Language` que levam a este idioma (`pt-PT` → `pt` → `pt-BR`). */
  readonly subtagsDoNavegador: readonly string[];
  readonly nivel: NivelDeIdioma;
  /** Quem responde pela tradução. `null` enquanto ninguém assumiu. */
  readonly mantenedor: string | null;
}

export const REGISTRO_DE_IDIOMAS = [
  {
    codigo: "en",
    nomeNativo: "English",
    rotuloCurto: "EN",
    // `en` e não `en-US`: com a tag pura o navegador resolve pela região de quem
    // lê (data, número), em vez de impor os EUA.
    tagBcp47: "en",
    subtagsDoNavegador: ["en"],
    // LeadPilot é só em inglês: o texto das telas já é a frase em inglês, e
    // `lib/i18n/traducoes/en.json` fica como rede para texto antigo em português.
    nivel: "completo",
    mantenedor: "LeadPilot",
  },
] as const satisfies readonly IdiomaRegistrado[];

export type IdiomaDoRegistro = (typeof REGISTRO_DE_IDIOMAS)[number];

/** Um idioma cujo nível permite aparecer para quem usa. */
export type IdiomaVisivel = Extract<IdiomaDoRegistro, { nivel: "telas_principais" | "completo" }>;

/** O nível deste idioma deixa ele aparecer para quem usa? */
export function nivelApareceParaQuemUsa(nivel: NivelDeIdioma): boolean {
  return nivel !== "em_construcao";
}

function ehVisivel(idioma: IdiomaDoRegistro): idioma is IdiomaVisivel {
  return nivelApareceParaQuemUsa(idioma.nivel);
}

/** Os idiomas que aparecem, na ordem do registro — o padrão do produto primeiro. */
export const IDIOMAS_VISIVEIS: readonly IdiomaVisivel[] = REGISTRO_DE_IDIOMAS.filter(ehVisivel);

/** Os que ainda não aparecem: citados na mensagem dos gates, para quem contribui saber que não precisa deles. */
export const IDIOMAS_EM_CONSTRUCAO: readonly IdiomaDoRegistro[] = REGISTRO_DE_IDIOMAS.filter(
  (idioma) => !nivelApareceParaQuemUsa(idioma.nivel),
);

/** Os dados de um idioma visível. O tipo garante que o código é visível; */
export function idiomaVisivelPorCodigo(codigo: IdiomaVisivel["codigo"]): IdiomaVisivel {
  return IDIOMAS_VISIVEIS.find((idioma) => idioma.codigo === codigo) ?? REGISTRO_DE_IDIOMAS[0];
}
