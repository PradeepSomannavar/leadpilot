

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

export type TipoDeLink = (typeof TIPOS_DE_LINK)[number]["id"];


export const EXEMPLO_DE_LINK = "https://…";

export const PREFIXO_DA_CHAVE = "link_";
export const TAMANHO_MAXIMO_DO_LINK = 1000;

export type LinksDoContato = Partial<Record<TipoDeLink, string>>;


export interface LinkExibivel {
  tipo: TipoDeLink;
  href: string;
}

export function chaveDoLink(type: TipoDeLink): string {
  return `${PREFIXO_DA_CHAVE}${type}`;
}


export function normalizarLink(raw: string | null | undefined): string | null {
  const text = (raw ?? "").trim();
  if (!text || text.length > TAMANHO_MAXIMO_DO_LINK) return null;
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


export function lerLinks(customFields: Record<string, unknown> | null | undefined): LinksDoContato {
  const links: LinksDoContato = {};
  for (const { id } of TIPOS_DE_LINK) {
    const value = customFields?.[chaveDoLink(id)];
    if (typeof value === "string" && value.trim()) links[id] = value.trim();
  }
  return links;
}


export function linksParaExibir(
  customFields: Record<string, unknown> | null | undefined,
): LinkExibivel[] {
  const links = lerLinks(customFields);
  const output: LinkExibivel[] = [];
  for (const { id } of TIPOS_DE_LINK) {
    const href = normalizarLink(links[id]);
    if (href) output.push({ tipo: id, href });
  }
  return output;
}


export function tiposInvalidos(links: LinksDoContato): TipoDeLink[] {
  return TIPOS_DE_LINK.filter(({ id }) => {
    const value = (links[id] ?? "").trim();
    return value !== "" && normalizarLink(value) === null;
  }).map(({ id }) => id);
}


export function aplicarLinks(
  customFields: Record<string, unknown> | null | undefined,
  links: LinksDoContato,
): Record<string, unknown> {
  const keysOurs = new Set<string>(TIPOS_DE_LINK.map(({ id }) => chaveDoLink(id)));
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(customFields ?? {})) {
    if (!keysOurs.has(key)) output[key] = value;
  }
  for (const { id } of TIPOS_DE_LINK) {
    const value = (links[id] ?? "").trim();
    if (value) output[chaveDoLink(id)] = value;
  }
  return output;
}


export function aplicarLinksAlterados(
  customFields: Record<string, unknown> | null | undefined,
  initial: LinksDoContato,
  edited: LinksDoContato,
): Record<string, unknown> {
  const output: Record<string, unknown> = { ...(customFields ?? {}) };
  for (const { id } of TIPOS_DE_LINK) {
    const newValue = (edited[id] ?? "").trim();
    if (newValue === (initial[id] ?? "").trim()) continue;
    if (newValue) output[chaveDoLink(id)] = newValue;
    else delete output[chaveDoLink(id)];
  }
  return output;
}
