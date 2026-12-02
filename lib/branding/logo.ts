


export const BUCKET_DE_LOGOS = "brand-logos";


export const TAMANHO_MAXIMO_DO_LOGO = 512 * 1024;


export const PREFIXO_DA_INSTALACAO = "platform/";


/** O prefixo da camada da ORGANIZAÇÃO — o uuid do tenant, sempre de fonte confiável. */
export function prefixoDaOrganizacao(organizationId: string): string {
  return `${organizationId}/`;
}


export type ExtensaoDeLogo = "png" | "jpg";


export const FORMA_DO_NOME_DO_LOGO =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:png|jpg)$/;


export function caminhoBateComPrefixo(path: string, prefix: string): boolean {
  if (prefix.length === 0 || !prefix.endsWith("/")) return false;
  if (!path.startsWith(prefix)) return false;
  return FORMA_DO_NOME_DO_LOGO.test(path.slice(prefix.length));
}


export function caminhoNovoDoLogo(prefix: string, extension: ExtensaoDeLogo): string {
  return `${prefix}${crypto.randomUUID()}.${extension}`;
}


export function urlPublicaDoLogo(path: string, base: string): string {
  return `${base.replace(/\/+$/, "")}/storage/v1/object/public/${BUCKET_DE_LOGOS}/${path.replace(/^\/+/, "")}`;
}


export function baseDoStorage(): string {
  if (typeof window !== "undefined") {
    return (window.__PUBLIC_ENV__?.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  }

  // ⚠️ O `process.env` INTEIRO, e NUNCA `process.env.NEXT_PUBLIC_SUPABASE_URL`.
  const key = ["NEXT", "PUBLIC", "SUPABASE", "URL"].join("_");
  return ((process.env as Record<string, string | undefined>)[key] ?? "").trim();
}


export function logoDaCamada(
  path: string | null | undefined,
  url: string | null | undefined,
  base: string = baseDoStorage(),
): string | null {
  const clean = (path ?? "").trim();
  if (clean.length > 0 && base.length > 0) return urlPublicaDoLogo(clean, base);
  const pasted = (url ?? "").trim();
  return pasted.length > 0 ? pasted : null;
}
