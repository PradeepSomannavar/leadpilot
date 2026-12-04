


export interface ParteDoTexto {

  texto: string;

  href?: string;
}


const TLDS = [
  "com\\.br",
  "net\\.br",
  "org\\.br",
  "gov\\.br",
  "edu\\.br",
  "com",
  "net",
  "org",
  "gov",
  "edu",
  "mil",
  "int",
  "br",
  "io",
  "dev",
  "app",
  "co",
  "me",
  "tv",
  "info",
  "biz",
  "shop",
  "store",
  "site",
  "online",
  "tech",
  "cloud",
  "link",
  "bio",
  "art",
  "design",
  "pro",
  "ai",
  "xyz",
].join("|");


const CANDIDATE = new RegExp(
  `(?:https?:\\/\\/|www\\.)[^\\s<>"'\`]+` +
    `|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+(?:${TLDS})(?![a-z0-9.-])` +
    `(?:[/?#][^\\s<>"'\`]*)?`,
  "gi",
);


const PREPEND_IN_FRONT = /[\p{L}\p{N}_@/.-]/u;


const SCORE_FINAL = ".,;:!?…\"'”’»";


const PAIRS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

function count(text: string, target: string): number {
  let total = 0;
  for (const c of text) if (c === target) total++;
  return total;
}


function withoutScoreOfPhrase(raw: string): string {
  let end = raw.length;
  while (end > 0) {
    const last = raw[end - 1]!;
    if (SCORE_FINAL.includes(last)) {
      end--;
      continue;
    }
    const opens = PAIRS[last];
    if (opens) {
      const inside = raw.slice(0, end);
      if (count(inside, last) > count(inside, opens)) {
        end--;
        continue;
      }
    }
    break;
  }
  return raw.slice(0, end);
}


export function hrefDoEndereco(address: string): string | null {
  const withSchema =
    /^(?:www\.|[a-z0-9-]+\.)/i.test(address) && !/^https?:\/\//i.test(address)
      ? `https://${address}`
      : address;
  let url: URL;
  try {
    url = new URL(withSchema);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  if (!url.hostname.includes(".") || url.hostname.startsWith(".") || url.hostname.endsWith(".")) {
    return null;
  }
  return withSchema;
}


export function partesComLinks(text: string): ParteDoTexto[] {
  if (!text) return [];
  const parts: ParteDoTexto[] = [];
  let cursor = 0;

  for (const found of text.matchAll(CANDIDATE)) {
    const start = found.index ?? 0;
    const before = start > 0 ? text[start - 1]! : "";

    if (before && PREPEND_IN_FRONT.test(before)) continue;

    const address = withoutScoreOfPhrase(found[0]);
    const href = hrefDoEndereco(address);
    if (!href) continue;

    if (start > cursor) parts.push({ texto: text.slice(cursor, start) });
    parts.push({ texto: address, href });
    cursor = start + address.length;
  }

  if (cursor < text.length) parts.push({ texto: text.slice(cursor) });
  return parts;
}
