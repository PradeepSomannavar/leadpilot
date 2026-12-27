

export const TIPOS_DE_LINK = [
  { id: "instagram", rotulo: "Instagram", curto: "IG" },


  { id: "bio", rotulo: "Link in bio", curto: "Bio" },
  { id: "site", rotulo: "Website", curto: "Website" },
  { id: "google_meu_negocio", rotulo: "Google Business Profile", curto: "Google" },
  { id: "facebook", rotulo: "Facebook", curto: "FB" },
  { id: "linkedin", rotulo: "LinkedIn", curto: "In" },
  { id: "tiktok", rotulo: "TikTok", curto: "TikTok" },
  { id: "youtube", rotulo: "YouTube", curto: "YT" },
  { id: "outro", rotulo: "Other", curto: "Link" },
] as const;

export type LinkType = (typeof TIPOS_DE_LINK)[number]["id"];


export const EXEMPLO_DE_LINK = "https://…";

export const KEY_PREFIX = "link_";
export const MAX_LINK_LENGTH = 1000;

export type ContactLinks = Partial<Record<LinkType, string>>;


export interface LinkExibivel {
  tipo: LinkType;
  href: string;
}

export function linkKey(type: LinkType): string {
  return `${KEY_PREFIX}${type}`;
}


export function normalizeLink(raw: string | null | undefined): string | null {
  const text = (raw ?? "").trim();
  if (!text || text.length > MAX_LINK_LENGTH) return null;
  if (text.startsWith("@")) return null;



  const withSchema = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  let url: URL;
  try {
    url = new URL(withSchema);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  if (!url.hostname.includes(".")) return null;
  return url.href;
}


export function readLinks(customFields: Record<string, unknown> | null | undefined): ContactLinks {
  const links: ContactLinks = {};
  for (const { id } of TIPOS_DE_LINK) {
    const value = customFields?.[linkKey(id)];
    if (typeof value === "string" && value.trim()) links[id] = value.trim();
  }
  return links;
}


export function linksToDisplay(
  customFields: Record<string, unknown> | null | undefined,
): LinkExibivel[] {
  const links = readLinks(customFields);
  const output: LinkExibivel[] = [];
  for (const { id } of TIPOS_DE_LINK) {
    const href = normalizeLink(links[id]);
    if (href) output.push({ tipo: id, href });
  }
  return output;
}


export function invalidTypes(links: ContactLinks): LinkType[] {
  return TIPOS_DE_LINK.filter(({ id }) => {
    const value = (links[id] ?? "").trim();
    return value !== "" && normalizeLink(value) === null;
  }).map(({ id }) => id);
}


export function applyLinks(
  customFields: Record<string, unknown> | null | undefined,
  links: ContactLinks,
): Record<string, unknown> {
  const keysOurs = new Set<string>(TIPOS_DE_LINK.map(({ id }) => linkKey(id)));
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(customFields ?? {})) {
    if (!keysOurs.has(key)) output[key] = value;
  }
  for (const { id } of TIPOS_DE_LINK) {
    const value = (links[id] ?? "").trim();
    if (value) output[linkKey(id)] = value;
  }
  return output;
}


export function applyChangedLinks(
  customFields: Record<string, unknown> | null | undefined,
  initial: ContactLinks,
  edited: ContactLinks,
): Record<string, unknown> {
  const output: Record<string, unknown> = { ...(customFields ?? {}) };
  for (const { id } of TIPOS_DE_LINK) {
    const newValue = (edited[id] ?? "").trim();
    if (newValue === (initial[id] ?? "").trim()) continue;
    if (newValue) output[linkKey(id)] = newValue;
    else delete output[linkKey(id)];
  }
  return output;
}
