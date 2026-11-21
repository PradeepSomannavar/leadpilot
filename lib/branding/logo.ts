/** Onde o logo MORA — o bucket, o caminho e a URL pública derivada dele. */

/** O bucket. Nome sem a marca do produto de propósito — ver `tests/unit/branding.test.ts`. */
export const BUCKET_DE_LOGOS = "brand-logos";

/** 512 KB. O mesmo número vive no `file_size_limit` do bucket (migration 0158). */
export const TAMANHO_MAXIMO_DO_LOGO = 512 * 1024;

/** O prefixo da camada da INSTALAÇÃO. */
export const PREFIXO_DA_INSTALACAO = "platform/";

/** O prefixo da camada da ORGANIZAÇÃO — o uuid do tenant, sempre de fonte confiável. */
export function prefixoDaOrganizacao(organizationId: string): string {
  return `${organizationId}/`;
}

/** As duas extensões que o farejador de bytes pode devolver. */
export type ExtensaoDeLogo = "png" | "jpg";

/** A FORMA do NOME de um arquivo de logo — `<uuid>.<png|jpg>`, sem barra nenhuma. */
export const FORMA_DO_NOME_DO_LOGO =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:png|jpg)$/;

/** O caminho está DENTRO do prefixo — e nada além disso. */
export function caminhoBateComPrefixo(caminho: string, prefixo: string): boolean {
  if (prefixo.length === 0 || !prefixo.endsWith("/")) return false;
  if (!caminho.startsWith(prefixo)) return false;
  return FORMA_DO_NOME_DO_LOGO.test(caminho.slice(prefixo.length));
}

/**
 * Um caminho novo dentro de um prefixo. O nome é um uuid v4 — não-enumerável e
 * sem nenhum dado do cliente dentro.
 */
export function caminhoNovoDoLogo(prefixo: string, extensao: ExtensaoDeLogo): string {
  return `${prefixo}${crypto.randomUUID()}.${extensao}`;
}

/** A URL pública de um caminho. PURA: recebe a base, não a procura. */
export function urlPublicaDoLogo(caminho: string, base: string): string {
  return `${base.replace(/\/+$/, "")}/storage/v1/object/public/${BUCKET_DE_LOGOS}/${caminho.replace(/^\/+/, "")}`;
}

/** A base do Storage, lida do MESMO lugar que `branding()` lê a marca. */
export function baseDoStorage(): string {
  if (typeof window !== "undefined") {
    return (window.__PUBLIC_ENV__?.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  }
  // ⚠️ O `process.env` INTEIRO, e NUNCA `process.env.NEXT_PUBLIC_SUPABASE_URL`.
  const chave = ["NEXT", "PUBLIC", "SUPABASE", "URL"].join("_");
  return ((process.env as Record<string, string | undefined>)[chave] ?? "").trim();
}

/** O que uma camada de marca mostra como logo: o ARQUIVO SUBIDO vence a URL colada. */
export function logoDaCamada(
  caminho: string | null | undefined,
  url: string | null | undefined,
  base: string = baseDoStorage(),
): string | null {
  const limpo = (caminho ?? "").trim();
  if (limpo.length > 0 && base.length > 0) return urlPublicaDoLogo(limpo, base);
  const colada = (url ?? "").trim();
  return colada.length > 0 ? colada : null;
}
