/** Destino interno seguro para o parâmetro `next` do login/MFA. */
export function safeNext(next: string | undefined | null, fallback: string): string {
  if (!next) return fallback;

  // Só caminho absoluto-na-raiz. Isto já elimina "https://evil", "//evil",
  // "javascript:...", "data:..." e qualquer coisa com esquema.
  if (!next.startsWith("/")) return fallback;

  // "//host" e "/\host" são protocol-relative: o browser sai do site.
  if (next.startsWith("//") || next.startsWith("/\\")) return fallback;

  // Barra invertida vira barra em vários agentes — normaliza antes de decidir.
  if (next.includes("\\")) return fallback;

  // Controle (0x00–0x1F, 0x7F) e espaço permitem contrabandear cabeçalho ou
  // enganar o parser. O range vai por código de propósito:
  if (/[\u0000-\u0020\u007f]/.test(next)) return fallback;

  return next;
}
