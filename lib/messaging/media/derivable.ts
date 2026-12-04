
export const TIPOS_DERIVAVEIS: ReadonlySet<string> = new Set([
  "audio",
  "image",
  "document",
  "video",
]);


export const DERIVACAO_TERMINADA: ReadonlySet<string> = new Set(["ready", "failed", "skipped"]);

/** O texto que substitui a string vazia quando a mídia não pôde ser lida. */
export const MARCADOR_NAO_LIDA = "[the customer sent media I couldn't interpret]";


export const TETO_DA_ESPERA_DA_DERIVACAO_MS = 120_000;
