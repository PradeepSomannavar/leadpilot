


export const MIN_SEARCH_LENGTH = 2;


export function normalizeSearchTerm(raw: string): string {
  return raw
    .trim()
    .split(/[\s,;]+/)
    .filter(Boolean)
    .join("*");
}


export function isSearchWorthQuerying(raw: string): boolean {
  const withoutGarbage = raw.replace(/[()*]/g, " ");
  return normalizeSearchTerm(withoutGarbage).length >= MIN_SEARCH_LENGTH;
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


export function termSafeForOr(raw: string): string {
  return (
    raw
      .trim()

      .replace(/[%_]/g, (m) => `\\${m}`)

      .replace(/[,()]/g, "*")
  );
}


export function termWithoutAccents(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[ßæœøđðłþıħŧĸ]/gi, (letter) => NOT_DECOMPOSE[letter.toLowerCase()] ?? letter)
    .toLowerCase();
}
