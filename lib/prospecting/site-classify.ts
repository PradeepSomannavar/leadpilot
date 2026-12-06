import { titleContent, hasLongDescription } from "@/lib/prospecting/leitura-do-html";



export const SITE_CLASSES = [
  "agregador",
  "sem-site",
  "site-ok",
  "site-ruim",
  "ssl-invalido",
  "fora-do-ar",
  "nao-medido",
] as const;
export type SiteClass = (typeof SITE_CLASSES)[number];

export const BLOCKED_MEASUREMENT_STATUS: ReadonlySet<number> = new Set([401, 403, 406, 429, 451, 503]);

export function statusBlocksMeasurement(status: number): boolean {
  return BLOCKED_MEASUREMENT_STATUS.has(status);
}

export function isImprovement(code: string): boolean {
  return code.startsWith("falta-");
}

export function measuredProblems(problems: readonly string[]): string[] {
  return problems.filter((p) => !isImprovement(p));
}

export function canCiteInPitch(site: { classe: SiteClass; provisorio: boolean }): boolean {
  return !site.provisorio && site.classe !== "nao-medido";
}

export const AGGREGATOR_DOMAINS = [
  "instagram.com",
  "facebook.com",
  "linktr.ee",
  "linkr.bio",
  "linkbio.co",
  "bio.link",
  "beacons.ai",
  "allmylinks.com",
  "solo.to",
  "campsite.bio",
  "carrd.co",
  "forms.gle",
  "api.whatsapp.com",
  "wa.me",
] as const;

export const SOCIAL_NETWORK_DOMAINS = [
  ["instagram.com", "instagram"],
  ["facebook.com", "facebook"],
  ["linkedin.com", "linkedin"],
] as const;

const CONSTRUCTORS_BY_URL: ReadonlyArray<readonly [string, string]> = [
  [".wixsite.com", "Wix"],
  ["sites.google.com", "Google Sites"],
  [".negocio.site", "Google Business Profile"],
  [".webnode.page", "Webnode"],
  [".webnode.com.br", "Webnode"],
  ["canva.site", "Canva"],
  [".my.canva.site", "Canva"],
  [".wordpress.com", "WordPress.com (free)"],
  [".site123.me", "SITE123"],
  [".lojaintegrada.com.br", "Loja Integrada"],
  [".comercioplus.com.br", "Comércio Plus"],
  [".goomer.app", "Goomer"],
  ["automatizo.dev.br", "Automatizo"],
];

const CONSTRUCTORS_BY_HTML: ReadonlyArray<readonly [string, string]> = [
  ["static.wixstatic.com", "Wix"],
  ["static.parastorage.com", "Wix"],
  ['generator" content="wix', "Wix"],
  ['generator" content="site123', "SITE123"],
  ['generator" content="webnode', "Webnode"],
  ["cdn.usite.pro", "uSite"],
  ["websitebuilder", "construtor de site"],
];

export const AUDIT_ITEMS = [
  "whatsapp",
  "tel",
  "mailto",
  "social",
  "mapa",
  "fotos",
  "titulo",
  "description",
  "favicon",
] as const;
export type AuditItem = (typeof AUDIT_ITEMS)[number];

export interface SiteAudit {
  tem: AuditItem[];
  falta: AuditItem[];
  inconclusivo?: boolean;
}

export function siteHost(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

export function isAggregator(url: string | null | undefined): boolean {
  const host = siteHost(url);
  if (!host) return true;
  return AGGREGATOR_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}

export function isMissingSite(url: string | null | undefined): boolean {
  return !url || url.trim() === "";
}

export function detectSiteBuilder(urlFinal: string, html: string): string | null {
  const lowercaseUrl = (urlFinal || "").toLowerCase();
  for (const [subscription, name] of CONSTRUCTORS_BY_URL) {
    if (lowercaseUrl.includes(subscription)) return name;
  }
  const lowercaseHtml = (html || "").toLowerCase();
  for (const [subscriptionLocal, nameLocal] of CONSTRUCTORS_BY_HTML) {
    if (lowercaseHtml.includes(subscriptionLocal)) return nameLocal;
  }
  return null;
}

const TITLES_EMPTY_ITEMS = new Set(["home", "index", "início", "inicio", "untitled"]);

export function buildChecklist(
  html: string,
  options: { inconclusivo?: boolean } = {},
): SiteAudit {
  if (options.inconclusivo) return { tem: [], falta: [], inconclusivo: true };
  const source = html || "";
  const lowercase = source.toLowerCase();
  const hasWhatsapp =
    lowercase.includes("wa.me/") || lowercase.includes("api.whatsapp.com");
  const present: Array<[AuditItem, boolean]> = [
    [
      "whatsapp",
      hasWhatsapp || lowercase.includes("whatsapp"),
    ],
    ["tel", lowercase.includes('href="tel:') || lowercase.includes("href='tel:") || hasWhatsapp],
    ["mailto", lowercase.includes("mailto:")],
    ["social", lowercase.includes("instagram.com") || lowercase.includes("facebook.com")],
    [
      "mapa",
      lowercase.includes("google.com/maps") ||
        lowercase.includes("maps.google") ||
        lowercase.includes("<address") ||
        /\b\d{5}-\d{3}\b/.test(source),
    ],
    ["fotos", (lowercase.match(/<img\b/g) ?? []).length >= 3],
    [
      "titulo",
      (() => {
        const text = (titleContent(source) ?? "").replace(/\s+/g, " ").trim();
        return text.length > 0 && !TITLES_EMPTY_ITEMS.has(text.toLowerCase());
      })(),
    ],
    ["description", hasLongDescription(source)],
    ["favicon", /rel=["'](?:shortcut )?icon/i.test(lowercase)],
  ];
  return {
    tem: present.filter(([, ok]) => ok).map(([nameLocal2]) => nameLocal2),
    falta: present.filter(([, ok]) => !ok).map(([nameLocal3]) => nameLocal3),
  };
}

export const MIN_REAL_PAGE_CHARS = 800;

export type NetworkError =
  | { tipo: "dns" }
  | { tipo: "ssl"; codigo: string }
  | { tipo: "transitoria" }
  | { tipo: "http"; status: number };

export interface ClassInput {
  agregador: boolean;
  semSite: boolean;
  erro?: NetworkError;
  urlFinal: string;
  problemas: string[];
}

export function deriveClass(entry: ClassInput): SiteClass {
  if (entry.agregador) return "agregador";
  if (entry.semSite) return "sem-site";
  if (entry.erro) {
    if (entry.erro.tipo === "dns") return "fora-do-ar";
    if (entry.erro.tipo === "transitoria") return "nao-medido";
    if (entry.erro.tipo === "ssl") return "ssl-invalido";
    if (entry.erro.tipo === "http" && statusBlocksMeasurement(entry.erro.status)) return "nao-medido";
    if (entry.erro.tipo === "http" && entry.erro.status >= 400) return "site-ruim";
  }
  if (entry.urlFinal.toLowerCase().startsWith("http://")) return "site-ruim";
  return measuredProblems(entry.problemas).length > 0 ? "site-ruim" : "site-ok";
}

const DESCRIPTIONS: Record<string, string> = {
  "sem-https": "no security padlock (shows as 'not secure' in the browser)",
  "http-sem-redirecionar": "the Google address opens without a padlock (the site has a secure version, but doesn't redirect to it)",
  "ssl-invalido": "invalid or expired security certificate (the browser shows a warning before opening)",
  "fora-do-ar": "the site doesn't open",
  "nao-medido": "we couldn't open the site from here (our access was blocked or the network is unstable) — it isn't a fault of the site",
  "medicao-bloqueada": "the site's server blocked our automated access (anti-bot protection) — for visitors, the site opens",
  "medicao-instavel": "our network couldn't open the site in time — it isn't proof that it's down",
  "dns-morto": "the website address no longer exists (the domain may have expired)",
  "nao-mobile": "doesn't open properly on mobile",
  lento: "too slow to load",
  "quase-vazia": "page practically empty (doesn't show services or contact)",
  "sem-atualizacao": "no sign of updates in years",
  "conteudo-misto": "secure page loading insecure items (parts may not even load)",
  whatsapp: "no WhatsApp button",
  tel: "no clickable phone",
  mailto: "no contact email",
  social: "no social media links",
  mapa: "no address or map",
  fotos: "no photos of the business",
  titulo: "no descriptive title on the tab",
  description: "no description to show on Google",
  favicon: "no icon on the browser tab",
};

export type TextTranslator = (textLocal: string) => string;
const WITHOUT_TRANSLATION: TextTranslator = (textLocal2) => textLocal2;

export function replaceMarkers(textLocal3: string, values: Record<string, string | number>): string {
  let output = textLocal3;
  for (const [nameLocal4, value] of Object.entries(values)) output = output.split(`{${nameLocal4}}`).join(String(value));
  return output;
}

export function describeProblem(codeLocal: string, t: TextTranslator = WITHOUT_TRANSLATION): string {
  if (codeLocal.startsWith("http-"))
    return replaceMarkers(t("the site responds with an error ({codigo})"), { codigo: codeLocal.slice("http-".length) });
  if (codeLocal.startsWith("construtor-"))
    return replaceMarkers(t("built with a website builder ({nome}) — looks the same as thousands of others"), {
      nome: codeLocal.slice("construtor-".length),
    });
  if (codeLocal.startsWith("sem-atualizacao-desde-"))
    return replaceMarkers(t("not updated since {data}"), { data: codeLocal.slice("sem-atualizacao-desde-".length) });
  if (codeLocal.startsWith("falta-")) {
    const item = codeLocal.slice("falta-".length);
    return Object.hasOwn(DESCRIPTIONS, item)
      ? t(DESCRIPTIONS[item] as string)
      : replaceMarkers(t("no {item}"), { item });
  }
  return Object.hasOwn(DESCRIPTIONS, codeLocal) ? t(DESCRIPTIONS[codeLocal] as string) : codeLocal;
}

export interface SiteEnrichment {
  ver: 1;
  classe: SiteClass;
  problemas: string[];
  checklist: SiteAudit;
  final_url: string | null;
  http_status: number | null;
  tempo_ms: number;
  conteudo_resumo: string | null;
  pagespeed: { nota: number; lcp: string | null; medida_em: string } | null;
  verificado_em: string;
  provisorio: boolean;
  tentativas: number;
}

export function pureVerdict(website: string | null | undefined, nowIso: string): SiteEnrichment | null {
  const empty: SiteAudit = { tem: [], falta: [] };
  if (isMissingSite(website)) {
    return {
      ver: 1, classe: "sem-site", problemas: [], checklist: empty,
      final_url: null, http_status: null, tempo_ms: 0,
      conteudo_resumo: null, pagespeed: null, verificado_em: nowIso,
      provisorio: false, tentativas: 0,
    };
  }
  if (isAggregator(website)) {
    return {
      ver: 1, classe: "agregador", problemas: [], checklist: empty,
      final_url: null, http_status: null, tempo_ms: 0,
      conteudo_resumo: null, pagespeed: null, verificado_em: nowIso,
      provisorio: false, tentativas: 0,
    };
  }
  return null;
}
