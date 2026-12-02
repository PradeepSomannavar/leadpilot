import { createHash } from "node:crypto";



/** Literal de string seguro DENTRO de `<script>`. */
function scriptLiteral(value: string): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function respostaDePonte(destination: string, brandName: string, message: string): Response {
  const script = `window.location.replace(${scriptLiteral(destination)});`;
  const hash = createHash("sha256").update(script).digest("base64");
  const target = escapeHtml(destination);
  const name = escapeHtml(brandName);

  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Going back to ${name}</title><body><p>${escapeHtml(message)}</p><a href="${target}">Continue on ${name}</a><script>${script}</script></body></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",


        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": `default-src 'none'; script-src 'sha256-${hash}'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
      },
    },
  );
}
