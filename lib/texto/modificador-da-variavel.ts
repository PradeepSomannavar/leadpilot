/** O MODIFICADOR de uma variável: `{{campo|data}}` e `{{campo|data:dd/mm/aaaa}}`. */
export const MODIFICADOR_DA_VARIAVEL = String.raw`(?:\|\s*(data(?::[^"“”{}\s|]+)?)\s*)?`;

/** O nome do modificador de data — o único que existe hoje. */
export const MODIFICADOR_DE_DATA = "data";
