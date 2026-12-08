


export const LOGO_BUCKET = "brand-logos";


export const MAX_LOGO_SIZE = 512 * 1024;


export const INSTALLATION_PREFIX = "platform/";


/** O prefixo da camada da ORGANIZAÇÃO — o uuid do tenant, sempre de fonte confiável. */
export function organizationPrefix(organizationId: string): string {
  return `${organizationId}/`;
}


export type LogoExtension = "png" | "jpg";


export const LOGO_NAME_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:png|jpg)$/;


export function pathMatchesPrefix(path: string, prefix: string): boolean {
  if (prefix.length === 0 || !prefix.endsWith("/")) return false;
  if (!path.startsWith(prefix)) return false;
  return LOGO_NAME_PATTERN.test(path.slice(prefix.length));
}


export function newLogoPath(prefix: string, extension: LogoExtension): string {
  return `${prefix}${crypto.randomUUID()}.${extension}`;
}


export function publicLogoUrl(path: string, base: string): string {
  return `${base.replace(/\/+$/, "")}/storage/v1/object/public/${LOGO_BUCKET}/${path.replace(/^\/+/, "")}`;
}


export function storageBase(): string {
  if (typeof window !== "undefined") {
    return (window.__PUBLIC_ENV__?.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  }

  // ⚠️ O `process.env` INTEIRO, e NUNCA `process.env.NEXT_PUBLIC_SUPABASE_URL`.
  const key = ["NEXT", "PUBLIC", "SUPABASE", "URL"].join("_");
  return ((process.env as Record<string, string | undefined>)[key] ?? "").trim();
}


export function layerLogo(
  path: string | null | undefined,
  url: string | null | undefined,
  base: string = storageBase(),
): string | null {
  const clean = (path ?? "").trim();
  if (clean.length > 0 && base.length > 0) return publicLogoUrl(clean, base);
  const pasted = (url ?? "").trim();
  return pasted.length > 0 ? pasted : null;
}
