/** O idioma da interface — o mínimo que faz a escolha SIGNIFICAR alguma coisa. */

import { IDIOMAS_VISIVEIS, type IdiomaVisivel } from "./registro";

/** Os códigos que a interface serve. Derivados do registro (`./registro`): */
export type Idioma = IdiomaVisivel["codigo"];
export const IDIOMAS: readonly Idioma[] = IDIOMAS_VISIVEIS.map((idioma) => idioma.codigo);

export const IDIOMA_PADRAO: Idioma = "en";

/** O que veio do perfil é um idioma que sabemos servir? */
export function normalizarIdioma(bruto: string | null | undefined): Idioma {
  return (IDIOMAS as readonly string[]).includes(bruto ?? "")
    ? (bruto as Idioma)
    : IDIOMA_PADRAO;
}

/**
 * Sinal de idioma de quem ainda não tem preferência salva: o cabeçalho
 * `Accept-Language` que o navegador manda em toda requisição.
 */
export function parseAcceptLanguage(header: string | null | undefined): Idioma | null {
  if (!header) return null;
  const candidatos = header
    .split(",")
    .map((parte) => {
      const [tagBruta, qBruto] = parte.trim().split(";q=");
      const q = qBruto ? Number.parseFloat(qBruto) : 1;
      return { tag: tagBruta?.trim().toLowerCase() ?? "", q: Number.isFinite(q) ? q : 1 };
    })
    .filter((candidato) => candidato.tag.length > 0)
    .sort((a, b) => b.q - a.q);

  for (const { tag } of candidatos) {
    const primario = tag.split("-")[0] ?? "";
    const servido = IDIOMAS_VISIVEIS.find((idioma) =>
      idioma.subtagsDoNavegador.some((subtag) => subtag === primario),
    );
    if (servido) return servido.codigo;
  }
  return null;
}

/** A lista de idiomas do navegador (`["es-MX", "es", "en"]`) para um idioma servido. */
export function idiomaDelNavegador(languages: readonly string[]): Idioma {
  return parseAcceptLanguage(languages.join(",")) ?? IDIOMA_PADRAO;
}

/**
 * O idioma do DICIONÁRIO para a etiqueta BCP-47 de um DESTINATÁRIO — o `pt-PT`
 * do país de Portugal, o `es` de um país que fale espanhol.
 */
export function idiomaDoTexto(tag: string | null | undefined): Idioma {
  return parseAcceptLanguage(tag) ?? IDIOMA_PADRAO;
}
