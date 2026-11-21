/** O nome do arquivo no DOWNLOAD (#2613). */
export function cabecalhoDeDownload(nome: string): string {
  const semAcento = nome.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const ascii = semAcento.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  // `encodeURIComponent` deixa `'`, `(`, `)` e `*` crus; a RFC 5987 pede
  // percent-encoding neles (attr-char não os inclui).
  const codificado = encodeURIComponent(nome).replace(/['()*]/g, (c) =>
    `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${codificado}`;
}

/**
 * O SDK do Storage codifica a URL inteira depois de montar `download` com
 * URLSearchParams.
 */
export function urlAssinadaParaDownload(urlAssinada: string, nome: string): string {
  const destino = new URL(urlAssinada);
  destino.searchParams.set("download", nome);
  return destino.toString();
}
