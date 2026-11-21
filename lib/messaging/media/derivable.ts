/**
 * Tipos de mensagem cujo conteúdo vira TEXTO antes de o agente responder
 * (áudio → transcrição, imagem → descrição, documento → extração).
 */
export const TIPOS_DERIVAVEIS: ReadonlySet<string> = new Set([
  "audio",
  "image",
  "document",
  "video",
]);

/** Estados finais de `messages.media_derived_status` — não há o que esperar. */
export const DERIVACAO_TERMINADA: ReadonlySet<string> = new Set(["ready", "failed", "skipped"]);

/** O texto que substitui a string vazia quando a mídia não pôde ser lida. */
export const MARCADOR_NAO_LIDA = "[the customer sent media I couldn't interpret]";

/** Teto de quanto uma resposta pode ESPERAR a derivação terminar. */
export const TETO_DA_ESPERA_DA_DERIVACAO_MS = 120_000;
