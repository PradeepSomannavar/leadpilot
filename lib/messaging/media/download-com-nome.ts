
export function cabecalhoDeDownload(name: string): string {
  const withoutAccent = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const ascii = withoutAccent.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");


  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) =>
    `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/**
 * O SDK do Storage codifica a URL inteira depois de montar `download` com
 * URLSearchParams.
 */
export function urlAssinadaParaDownload(urlSigned: string, name: string): string {
  const destination = new URL(urlSigned);
  destination.searchParams.set("download", name);
  return destination.toString();
}
