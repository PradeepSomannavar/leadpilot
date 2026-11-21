/** A prévia que a lista da Inbox mostra (`conversations.last_message_preview`). */
import { parseVcard } from "@/lib/messaging/contact-card";

/** Teto histórico da coluna — o valor que `previewFromMessage` já usava. */
const LIMITE = 280;

/**
 * O rótulo de cada tipo quando a mensagem não tem corpo (#2742, item 2 do
 * enunciado: "o mesmo cuidado para os outros tipos").
 */
export const ROTULO_DO_TIPO: Record<string, string> = {
  image: "Image",
  audio: "Audio",
  video: "Video",
  document: "Document",
  sticker: "Sticker",
  location: "Shared location",
  contact: "Contact",
  reaction: "Reaction",
  system: "System",
};

/**
 * Prévia de UMA mensagem, dada pelo corpo (quando existe) e pelo tipo já
 * resolvido (`resolveMessageType` / `EntradaDeGrupo.type`).
 */
export function previaDaMensagem(body: string | null | undefined, tipo: string): string {
  if (body) {
    if (body.includes("BEGIN:VCARD")) {
      const nome = parseVcard(body)?.name;
      if (nome) return `Contato: ${nome}`.slice(0, LIMITE);
    } else if (tipo === "contact") {
      // `contactMessage.displayName` — o nome que o payload traz quando não há
      // cartão. Já é nome de gente; só ganha o rótulo que o cartão ganharia.
      return `Contato: ${body.trim()}`.slice(0, LIMITE);
    } else {
      return body.slice(0, LIMITE);
    }
  }
  if (tipo === "text") return "";
  return ROTULO_DO_TIPO[tipo] ?? `[${tipo}]`;
}
