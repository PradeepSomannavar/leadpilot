

export const BUCKET_DAS_FOTOS = "catalog-photos";


export const MAXIMO_DE_FOTOS = 5;


export const TAMANHO_MAXIMO_DA_FOTO = 5 * 1024 * 1024;


export { extensaoDe, farejarTipo } from "@/lib/branding/logo-arquivo";

const FILE_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png)$/;


export function fotoPertenceAoProduto(path: string, orgId: string, productId: string): boolean {
  const prefix = `${orgId}/${productId}/`;
  return path.startsWith(prefix) && FILE_SHAPE.test(path.slice(prefix.length));
}

export function mimeDaFoto(path: string): "image/png" | "image/jpeg" {
  return path.endsWith(".png") ? "image/png" : "image/jpeg";
}


export function conferirNovaOrdem(
  current: readonly string[],
  newValue: readonly string[],
): { ok: true; removidas: string[] } | { ok: false } {
  if (new Set(newValue).size !== newValue.length) return { ok: false };
  if (newValue.some((c) => !current.includes(c))) return { ok: false };
  return { ok: true, removidas: current.filter((c) => !newValue.includes(c)) };
}
