

import { decodificarBytesDeTexto } from "@/lib/contacts/csv";


export class ArquivoBinarioError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArquivoBinarioError";
  }
}


export function extractMarkdownText(buffer: Buffer): string {
  const decoded = decodificarBytesDeTexto(buffer);
  if ("binario" in decoded) {
    throw new ArquivoBinarioError("the bytes don't form Markdown or plain text");
  }
  const raw = decoded.texto;


  if (raw.trimStart().startsWith("---")) {


    const afterOpen = raw.indexOf("---") + 3;
    const closeIdx = raw.indexOf("\n---", afterOpen);
    if (closeIdx !== -1) {

      return raw
        .slice(closeIdx + 4)
        .replace(/^\n/, "")
        .trim();
    }
  }

  return raw.trim();
}
