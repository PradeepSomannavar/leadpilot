/** Imagem colada no composer (Ctrl/Cmd+V), padrão WhatsApp. */

/** Extensão canônica por mime — espelha o mapa de `lib/messaging/media/types`. */
const EXT_POR_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

function ehImagem(tipo: string | undefined): boolean {
  return !!tipo && tipo.split(";")[0]!.trim().toLowerCase().startsWith("image/");
}

/** Extrai a imagem de um clipboard, ou `null` se não houver uma. */
export function imagemDoClipboard(dados: DataTransfer | null, carimbo: Date): File | null {
  if (!dados) return null;

  const daLista = Array.from(dados.files ?? []).find((f) => ehImagem(f.type));
  const dosItens = daLista
    ? null
    : Array.from(dados.items ?? [])
        .filter((i) => i.kind === "file" && ehImagem(i.type))
        .map((i) => i.getAsFile())
        .find((f): f is File => f !== null);

  const arquivo = daLista ?? dosItens ?? null;
  // Arquivo de 0 byte existe (colagem de uma referência que o browser não
  // conseguiu materializar) e subiria só para o servidor recusar com …
  if (!arquivo || arquivo.size <= 0) return null;

  return new File([arquivo], nomeDaColagem(arquivo, carimbo), {
    type: arquivo.type,
    lastModified: arquivo.lastModified,
  });
}

/** Nome para o arquivo colado. */
function nomeDaColagem(arquivo: File, carimbo: Date): string {
  const generico = !arquivo.name || /^image\.[a-z0-9]+$/i.test(arquivo.name);
  if (!generico) return arquivo.name;

  const ext = EXT_POR_MIME[arquivo.type.split(";")[0]!.trim().toLowerCase()] ?? "png";
  const iso = carimbo.toISOString().slice(0, 19).replace(/[:T]/g, "-");
  return `imagem-colada-${iso}.${ext}`;
}
