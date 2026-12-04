


export const PISO_DA_BUSCA = 2;


export function normalizarTermoDeBusca(raw: string): string {
  return raw
    .trim()
    .split(/[\s,;]+/)
    .filter(Boolean)
    .join("*");
}


export function buscaValeConsulta(raw: string): boolean {
  const withoutGarbage = raw.replace(/[()*]/g, " ");
  return normalizarTermoDeBusca(withoutGarbage).length >= PISO_DA_BUSCA;
}


const NOT_DECOMPOSE: Record<string, string> = {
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


export function termoSeguroParaOr(raw: string): string {
  return (
    raw
      .trim()

      .replace(/[%_]/g, (m) => `\\${m}`)

      .replace(/[,()]/g, "*")
  );
}


export function termoSemAcento(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[ßæœøđðłþıħŧĸ]/gi, (letter) => NOT_DECOMPOSE[letter.toLowerCase()] ?? letter)
    .toLowerCase();
}
