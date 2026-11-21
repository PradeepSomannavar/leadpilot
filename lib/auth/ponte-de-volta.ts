import { createHash } from "node:crypto";

/** A PONTE DE VOLTA — o documento same-origin que fecha uma navegação de OAuth. */

/** Literal de string seguro DENTRO de `<script>`. */
function literalDeScript(valor: string): string {
  return JSON.stringify(valor).replace(/</g, "\\u003c");
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function respostaDePonte(destino: string, nomeDaMarca: string, mensagem: string): Response {
  const script = `window.location.replace(${literalDeScript(destino)});`;
  const hash = createHash("sha256").update(script).digest("base64");
  const alvo = escapeHtml(destino);
  const nome = escapeHtml(nomeDaMarca);

  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Going back to ${nome}</title><body><p>${escapeHtml(mensagem)}</p><a href="${alvo}">Continue on ${nome}</a><script>${script}</script></body></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        // `no-store`: o documento é o último passo de um fluxo com `code` de uso
        // único na URL. Guardá-lo em cache serviria a ponte errada depois.
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": `default-src 'none'; script-src 'sha256-${hash}'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
      },
    },
  );
}
