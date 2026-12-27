
export const DERIVABLE_TYPES: ReadonlySet<string> = new Set([
  "audio",
  "image",
  "document",
  "video",
]);


export const DERIVATION_FINISHED: ReadonlySet<string> = new Set(["ready", "failed", "skipped"]);

/** O texto que substitui a string vazia quando a mídia não pôde ser lida. */
export const UNREAD_MARKER = "[the customer sent media I couldn't interpret]";


export const DERIVATION_WAIT_CAP_MS = 120_000;
