import { OUTPUT_NEUTRALS, type OutputBranding } from "@/lib/branding/saida";
import { IDIOMA_PADRAO, type Idioma } from "@/lib/i18n/idiomas";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function estruturaDeEmail(
  brand: OutputBranding,
  content: string,
  language: Idioma = IDIOMA_PADRAO,
): string {
  const logo = brand.logoUrl
    ? `<p style="margin:0 0 24px"><img src="${escapeHtml(brand.logoUrl)}" alt="${escapeHtml(brand.nome)}" height="40" style="height:40px;width:auto;max-width:200px;border:0;display:block"></p>`
    : "";
  return `<!doctype html>
<html lang="${language}">
<body style="margin:0;padding:0;background:${OUTPUT_NEUTRALS.fundo};font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:${OUTPUT_NEUTRALS.texto}">
  <div style="max-width:560px;margin:0 auto;padding:32px 24px">
    ${logo}
${content}
  </div>
</body>
</html>`;
}
