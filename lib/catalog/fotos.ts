

export const PHOTO_BUCKET = "catalog-photos";


export const MAX_PHOTOS = 5;


export const MAX_PHOTO_SIZE = 5 * 1024 * 1024;


export { extensionOf, sniffType } from "@/lib/branding/logo-arquivo";

const FILE_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png)$/;


export function photoBelongsToProduct(path: string, orgId: string, productId: string): boolean {
  const prefix = `${orgId}/${productId}/`;
  return path.startsWith(prefix) && FILE_SHAPE.test(path.slice(prefix.length));
}

export function photoMime(path: string): "image/png" | "image/jpeg" {
  return path.endsWith(".png") ? "image/png" : "image/jpeg";
}


export function verifyNewOrder(
  current: readonly string[],
  newValue: readonly string[],
): { ok: true; removidas: string[] } | { ok: false } {
  if (new Set(newValue).size !== newValue.length) return { ok: false };
  if (newValue.some((c) => !current.includes(c))) return { ok: false };
  return { ok: true, removidas: current.filter((c) => !newValue.includes(c)) };
}
