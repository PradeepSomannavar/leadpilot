/** O TEXTO DO ACERVO — de bytes a markdown, sem mojibake. */

import { decodificarBytesDeTexto } from "@/lib/contacts/csv";

/** O arquivo não é texto: os bytes não formam Markdown nem texto puro. */
export class ArquivoBinarioError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArquivoBinarioError";
  }
}

/**
 * Extrai o texto de um buffer de markdown e descarta o frontmatter YAML
 * (`---`…`---`), que é metadado do arquivo — quem lê o trecho é o agente, e …
 */
export function extractMarkdownText(buffer: Buffer): string {
  const decodificado = decodificarBytesDeTexto(buffer);
  if ("binario" in decodificado) {
    throw new ArquivoBinarioError("the bytes don't form Markdown or plain text");
  }
  const raw = decodificado.texto;

  // Frontmatter é bloco de abertura; `---` no meio do texto é linha horizontal.
  if (raw.trimStart().startsWith("---")) {
    // Acha o `---` de fechamento, que precisa estar sozinho numa linha depois
    // da abertura.
    const afterOpen = raw.indexOf("---") + 3; // pula o `---` de abertura
    const closeIdx = raw.indexOf("\n---", afterOpen);
    if (closeIdx !== -1) {
      // Tudo depois do fechamento, sem a quebra que veio colada nele.
      return raw
        .slice(closeIdx + 4)
        .replace(/^\n/, "")
        .trim();
    }
  }

  return raw.trim();
}
