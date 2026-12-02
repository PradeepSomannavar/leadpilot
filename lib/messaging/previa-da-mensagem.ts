
import { parseVcard } from "@/lib/messaging/contact-card";


const LIMIT = 280;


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


export function previaDaMensagem(body: string | null | undefined, type: string): string {
  if (body) {
    if (body.includes("BEGIN:VCARD")) {
      const name = parseVcard(body)?.name;
      if (name) return `Contato: ${name}`.slice(0, LIMIT);
    } else if (type === "contact") {


      return `Contato: ${body.trim()}`.slice(0, LIMIT);
    } else {
      return body.slice(0, LIMIT);
    }
  }
  if (type === "text") return "";
  return ROTULO_DO_TIPO[type] ?? `[${type}]`;
}
