import { conteudoDoTitulo, temDescricaoLonga } from "@/lib/prospecting/leitura-do-html";



export const CLASSES_DE_SITE = [
  "agregador",
  "sem-site",
  "site-ok",
  "site-ruim",
  "ssl-invalido",
  "fora-do-ar",
  "nao-medido",
] as const;
export type ClasseDeSite = (typeof CLASSES_DE_SITE)[number];

export const STATUS_DE_MEDICAO_BLOQUEADA: ReadonlySet<number> = new Set([401, 403, 406, 429, 451, 503]);

export function statusBloqueiaMedicao(status: number): boolean {
  return STATUS_DE_MEDICAO_BLOQUEADA.has(status);
}

export function ehMelhoria(code: string): boolean {
  return code.startsWith("falta-");
}

export function problemasMedidos(problems: readonly string[]): string[] {
  return problems.filter((p) => !ehMelhoria(p));
}

export function citavelNoArgumento(site: { classe: ClasseDeSite; provisorio: boolean }): boolean {
  return !site.provisorio && site.classe !== "nao-medido";
}

export const DOMINIOS_AGREGADORES = [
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

export const DOMINIOS_DE_REDE = [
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

export const ITENS_DO_RAIO_X = [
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
export type ItemDoRaioX = (typeof ITENS_DO_RAIO_X)[number];

export interface RaioXDoSite {
  tem: ItemDoRaioX[];
  falta: ItemDoRaioX[];
  inconclusivo?: boolean;
}

export function hostDeSite(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

export function ehAgregador(url: string | null | undefined): boolean {
  const host = hostDeSite(url);
  if (!host) return true;
  return DOMINIOS_AGREGADORES.some((d) => host === d || host.endsWith(`.${d}`));
}

export function ehSemSite(url: string | null | undefined): boolean {
  return !url || url.trim() === "";
}

export function detectarConstrutor(urlFinal: string, html: string): string | null {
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

export function montarChecklist(
  html: string,
  options: { inconclusivo?: boolean } = {},
): RaioXDoSite {
  if (options.inconclusivo) return { tem: [], falta: [], inconclusivo: true };
  const source = html || "";
  const lowercase = source.toLowerCase();
  const hasWhatsapp =
    lowercase.includes("wa.me/") || lowercase.includes("api.whatsapp.com");
  const present: Array<[ItemDoRaioX, boolean]> = [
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
        const text = (conteudoDoTitulo(source) ?? "").replace(/\s+/g, " ").trim();
        return text.length > 0 && !TITLES_EMPTY_ITEMS.has(text.toLowerCase());
      })(),
    ],
    ["description", temDescricaoLonga(source)],
    ["favicon", /rel=["'](?:shortcut )?icon/i.test(lowercase)],
  ];
  return {
    tem: present.filter(([, ok]) => ok).map(([nameLocal2]) => nameLocal2),
    falta: present.filter(([, ok]) => !ok).map(([nameLocal3]) => nameLocal3),
  };
}

export const MINIMO_CHARS_PAGINA_REAL = 800;

export type ErroDeRede =
  | { tipo: "dns" }
  | { tipo: "ssl"; codigo: string }
  | { tipo: "transitoria" }
  | { tipo: "http"; status: number };

export interface EntradaDaClasse {
  agregador: boolean;
  semSite: boolean;
  erro?: ErroDeRede;
  urlFinal: string;
  problemas: string[];
}

export function derivarClasse(entry: EntradaDaClasse): ClasseDeSite {
  if (entry.agregador) return "agregador";
  if (entry.semSite) return "sem-site";
  if (entry.erro) {
    if (entry.erro.tipo === "dns") return "fora-do-ar";
    if (entry.erro.tipo === "transitoria") return "nao-medido";
    if (entry.erro.tipo === "ssl") return "ssl-invalido";
    if (entry.erro.tipo === "http" && statusBloqueiaMedicao(entry.erro.status)) return "nao-medido";
    if (entry.erro.tipo === "http" && entry.erro.status >= 400) return "site-ruim";
  }
  if (entry.urlFinal.toLowerCase().startsWith("http://")) return "site-ruim";
  return problemasMedidos(entry.problemas).length > 0 ? "site-ruim" : "site-ok";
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

export type TradutorDeTexto = (textLocal: string) => string;
const WITHOUT_TRANSLATION: TradutorDeTexto = (textLocal2) => textLocal2;

export function trocarMarcadores(textLocal3: string, values: Record<string, string | number>): string {
  let output = textLocal3;
  for (const [nameLocal4, value] of Object.entries(values)) output = output.split(`{${nameLocal4}}`).join(String(value));
  return output;
}

export function descreverProblema(codeLocal: string, t: TradutorDeTexto = WITHOUT_TRANSLATION): string {
  if (codeLocal.startsWith("http-"))
    return trocarMarcadores(t("the site responds with an error ({codigo})"), { codigo: codeLocal.slice("http-".length) });
  if (codeLocal.startsWith("construtor-"))
    return trocarMarcadores(t("built with a website builder ({nome}) — looks the same as thousands of others"), {
      nome: codeLocal.slice("construtor-".length),
    });
  if (codeLocal.startsWith("sem-atualizacao-desde-"))
    return trocarMarcadores(t("not updated since {data}"), { data: codeLocal.slice("sem-atualizacao-desde-".length) });
  if (codeLocal.startsWith("falta-")) {
    const item = codeLocal.slice("falta-".length);
    return Object.hasOwn(DESCRIPTIONS, item)
      ? t(DESCRIPTIONS[item] as string)
      : trocarMarcadores(t("no {item}"), { item });
  }
  return Object.hasOwn(DESCRIPTIONS, codeLocal) ? t(DESCRIPTIONS[codeLocal] as string) : codeLocal;
}

export interface SiteEnrichment {
  ver: 1;
  classe: ClasseDeSite;
  problemas: string[];
  checklist: RaioXDoSite;
  final_url: string | null;
  http_status: number | null;
  tempo_ms: number;
  conteudo_resumo: string | null;
  pagespeed: { nota: number; lcp: string | null; medida_em: string } | null;
  verificado_em: string;
  provisorio: boolean;
  tentativas: number;
}

export function vereditoPuro(website: string | null | undefined, nowIso: string): SiteEnrichment | null {
  const empty: RaioXDoSite = { tem: [], falta: [] };
  if (ehSemSite(website)) {
    return {
      ver: 1, classe: "sem-site", problemas: [], checklist: empty,
      final_url: null, http_status: null, tempo_ms: 0,
      conteudo_resumo: null, pagespeed: null, verificado_em: nowIso,
      provisorio: false, tentativas: 0,
    };
  }
  if (ehAgregador(website)) {
    return {
      ver: 1, classe: "agregador", problemas: [], checklist: empty,
      final_url: null, http_status: null, tempo_ms: 0,
      conteudo_resumo: null, pagespeed: null, verificado_em: nowIso,
      provisorio: false, tentativas: 0,
    };
  }
  return null;
}
