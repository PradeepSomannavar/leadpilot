import { OUTPUT_NEUTRALS, type OutputBranding } from "@/lib/branding/saida";
import { traduzir } from "@/lib/i18n/dicionario";
import { IDIOMA_PADRAO, type Idioma } from "@/lib/i18n/idiomas";

import { estruturaDeEmail } from "./estrutura";
import { preencher } from "./texto";


export type ModeloDeAcesso = "confirmation" | "recovery";

export const MODELOS_DE_ACESSO: readonly ModeloDeAcesso[] = ["confirmation", "recovery"];

interface CopyOfTemplate {
  assunto: string;
  titulo: string;
  corpo: string;
  botao: string;
  rodape: string;
}

function copyOfTemplate(template: ModeloDeAcesso, brand: OutputBranding, language: Idioma): CopyOfTemplate {
  const t = (text: string) => preencher(traduzir(text, language), { marca: brand.nome });

  if (template === "confirmation") {
    return {
      assunto: t("Confirm your email · {marca}"),
      titulo: t("Confirm your email"),
      corpo: t(
        "Your {marca} account is almost ready. Click the button below to confirm your email and activate your account.",
      ),
      botao: t("Confirm email"),
      rodape: t("If you didn't create this account, ignore this email."),
    };
  }

  return {
    assunto: t("Reset your password · {marca}"),
    titulo: t("Reset your password"),
    corpo: t(
      "We received a request to reset the password for your {marca} account. Click the button below to choose a new one.",
    ),
    botao: t("Set new password"),
    rodape: t("If you didn't request this, ignore this email — your password stays the same."),
  };
}

export function assuntoDoModelo(
  templateLocal: ModeloDeAcesso,
  brandLocal: OutputBranding,
  languageLocal: Idioma = IDIOMA_PADRAO,
): string {
  return copyOfTemplate(templateLocal, brandLocal, languageLocal).assunto;
}

export function montarTemplateDeAcesso(
  templateLocal2: ModeloDeAcesso,
  brandLocal2: OutputBranding,
  languageLocal2: Idioma = IDIOMA_PADRAO,
): string {
  const t = copyOfTemplate(templateLocal2, brandLocal2, languageLocal2);

  const destination = "{{ .RedirectTo }}&token_hash={{ .TokenHash }}";

  return estruturaDeEmail(
    brandLocal2,
    `    <h1 style="font-size:22px;line-height:1.3;margin:0 0 16px;color:${OUTPUT_NEUTRALS.texto}">
      ${escapeHtml(t.titulo)}
    </h1>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.5">
      ${escapeHtml(t.corpo)}
    </p>
    <p style="margin:24px 0">
      <a href="${destination}" style="display:inline-block;padding:12px 24px;background:${brandLocal2.accent};color:${brandLocal2.accentFg};border-radius:6px;text-decoration:none;font-weight:600">
        ${escapeHtml(t.botao)}
      </a>
    </p>
    <p style="margin:0 0 8px;font-size:13px;color:${OUTPUT_NEUTRALS.suave}">
      ${escapeHtml(traduzir("Or copy and paste this link into your browser:", languageLocal2))}<br>
      <span style="word-break:break-all;color:${brandLocal2.accent}">${destination}</span>
    </p>
    <p style="margin:24px 0 0;font-size:13px;color:${OUTPUT_NEUTRALS.suave}">
      ${escapeHtml(t.rodape)}
    </p>`,
    languageLocal2,
  );
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
