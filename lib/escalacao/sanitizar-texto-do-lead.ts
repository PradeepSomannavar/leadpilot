


export const TETOS_DO_TEXTO_DO_LEAD = {
  title: 90,
  summary: 160,
  blocker: 160,
} as const;


const URL_WITH_SCHEME = /\bhttps?:\/\/\S+/gi;

const URL_WITH_WWW = /\bwww\.\S+/gi;

const DOMAIN_NU = /\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/\S*)?/gi;

const RACE_OF_DIGITS = /\+?\d[\d().\-\s]{5,}\d/g;

const MARKERS = /[*_~`]/g;

const CONTROLS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

function countDigits(excerpt: string): number {
  let n = 0;
  for (const c of excerpt) if (c >= "0" && c <= "9") n += 1;
  return n;
}


export function semUrls(text: string): string {
  return text.replace(URL_WITH_SCHEME, " ").replace(URL_WITH_WWW, " ").replace(DOMAIN_NU, " ");
}


export function sanitizarTextoDoLead(
  raw: string | null | undefined,
  max: number,
): string | null {
  if (typeof raw !== "string") return null;

  const clean = semUrls(raw)
    .replace(RACE_OF_DIGITS, (excerptLocal) => (countDigits(excerptLocal) >= 8 ? " " : excerptLocal))
    .replace(MARKERS, "")
    .replace(CONTROLS, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (clean === "") return null;

  const chars = [...clean];
  if (chars.length <= max) return clean;


  return chars.slice(0, Math.max(0, max - 1)).join("").trimEnd() + "…";
}
