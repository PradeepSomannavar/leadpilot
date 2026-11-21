/** AS FOTOS DO PRODUTO — as regras que a rota, a tela e o agente compartilham. */

export const BUCKET_DAS_FOTOS = "catalog-photos";

/** O mesmo `cardinality(fotos) <= 5` do CHECK da 0390. */
export const MAXIMO_DE_FOTOS = 5;

/** 5 MB: o `file_size_limit` do bucket, e o teto de imagem do WhatsApp oficial. */
export const TAMANHO_MAXIMO_DA_FOTO = 5 * 1024 * 1024;

/**
 * O formato é decidido pela ASSINATURA dos bytes — `farejarTipo`, o mesmo
 * farejador do logo (`lib/branding/logo-arquivo.ts`), que aceita exatamente …
 */
export { extensaoDe, farejarTipo } from "@/lib/branding/logo-arquivo";

const FORMA_DO_ARQUIVO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png)$/;

/** O caminho É desta organização e deste produto, na forma exata que a rota gera? */
export function fotoPertenceAoProduto(caminho: string, orgId: string, produtoId: string): boolean {
  const prefixo = `${orgId}/${produtoId}/`;
  return caminho.startsWith(prefixo) && FORMA_DO_ARQUIVO.test(caminho.slice(prefixo.length));
}

export function mimeDaFoto(caminho: string): "image/png" | "image/jpeg" {
  return caminho.endsWith(".png") ? "image/png" : "image/jpeg";
}

/** A nova ordem que a tela mandou: só reordena e remove, nunca acrescenta. */
export function conferirNovaOrdem(
  atual: readonly string[],
  nova: readonly string[],
): { ok: true; removidas: string[] } | { ok: false } {
  if (new Set(nova).size !== nova.length) return { ok: false };
  if (nova.some((c) => !atual.includes(c))) return { ok: false };
  return { ok: true, removidas: atual.filter((c) => !nova.includes(c)) };
}
