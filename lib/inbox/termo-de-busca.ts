/** As regras do termo que a pessoa digita na busca — do Inbox e dos contatos. */

/** Quantos caracteres o termo precisa ter, DEPOIS de normalizado, para ir ao banco. */
export const PISO_DA_BUSCA = 2;

/** Colapsa os separadores do termo digitado num curinga do PostgREST. */
export function normalizarTermoDeBusca(bruto: string): string {
  return bruto
    .trim()
    .split(/[\s,;]+/)
    .filter(Boolean)
    .join("*");
}

/** O termo digitado vale uma consulta ao banco? */
export function buscaValeConsulta(bruto: string): boolean {
  const semLixo = bruto.replace(/[()*]/g, " ");
  return normalizarTermoDeBusca(semLixo).length >= PISO_DA_BUSCA;
}

/** Letras que o NFD não decompõe — o `unaccent` do Postgres mapeia todas elas. */
const NAO_DECOMPOEM: Record<string, string> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  đ: "d",
  ð: "d",
  ł: "l",
  þ: "th",
  ı: "i",
  ħ: "h",
  ŧ: "t",
  ĸ: "k",
};

/** Prepara o termo digitado para viajar dentro de um `or=` do PostgREST. */
export function termoSeguroParaOr(bruto: string): string {
  return (
    bruto
      .trim()
      // curingas do `ilike` (Postgres)
      .replace(/[%_]/g, (m) => `\\${m}`)
      // gramática do `or=` (PostgREST) — viram o próprio curinga
      .replace(/[,()]/g, "*")
  );
}

/** O termo como o BANCO o guarda: sem acento e em minúscula (#3918). */
export function termoSemAcento(bruto: string): string {
  return bruto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[ßæœøđðłþıħŧĸ]/gi, (letra) => NAO_DECOMPOEM[letra.toLowerCase()] ?? letra)
    .toLowerCase();
}
