import { NEUTROS_DE_SAIDA, type MarcaDeSaida } from "@/lib/branding/saida";
import { traduzir } from "@/lib/i18n/dicionario";
import { IDIOMA_PADRAO, type Idioma } from "@/lib/i18n/idiomas";

import { estruturaDeEmail } from "./estrutura";
import { preencher } from "./texto";

/**
 * Os dois e-mails de ACESSO — confirmar conta e redefinir senha — no formato
 * que o GoTrue renderiza.
 */

export type ModeloDeAcesso = "confirmation" | "recovery";

export const MODELOS_DE_ACESSO: readonly ModeloDeAcesso[] = ["confirmation", "recovery"];

interface CopiaDoModelo {
  assunto: string;
  titulo: string;
  corpo: string;
  botao: string;
  rodape: string;
}

/** O texto de cada modelo, já traduzido e com a marca aplicada. */
function copiaDoModelo(modelo: ModeloDeAcesso, marca: MarcaDeSaida, idioma: Idioma): CopiaDoModelo {
  const t = (texto: string) => preencher(traduzir(texto, idioma), { marca: marca.nome });

  if (modelo === "confirmation") {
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
  modelo: ModeloDeAcesso,
  marca: MarcaDeSaida,
  idioma: Idioma = IDIOMA_PADRAO,
): string {
  return copiaDoModelo(modelo, marca, idioma).assunto;
}

/** O molde, com a marca da INSTALAÇÃO já aplicada. */
export function montarTemplateDeAcesso(
  modelo: ModeloDeAcesso,
  marca: MarcaDeSaida,
  idioma: Idioma = IDIOMA_PADRAO,
): string {
  const t = copiaDoModelo(modelo, marca, idioma);

  // As chaves duplas ficam CRUAS de propósito: o GoTrue as substitui.
  const destino = "{{ .RedirectTo }}&token_hash={{ .TokenHash }}";

  return estruturaDeEmail(
    marca,
    `    <h1 style="font-size:22px;line-height:1.3;margin:0 0 16px;color:${NEUTROS_DE_SAIDA.texto}">
      ${escapeHtml(t.titulo)}
    </h1>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.5">
      ${escapeHtml(t.corpo)}
    </p>
    <p style="margin:24px 0">
      <a href="${destino}" style="display:inline-block;padding:12px 24px;background:${marca.accent};color:${marca.accentFg};border-radius:6px;text-decoration:none;font-weight:600">
        ${escapeHtml(t.botao)}
      </a>
    </p>
    <p style="margin:0 0 8px;font-size:13px;color:${NEUTROS_DE_SAIDA.suave}">
      ${escapeHtml(traduzir("Or copy and paste this link into your browser:", idioma))}<br>
      <span style="word-break:break-all;color:${marca.accent}">${destino}</span>
    </p>
    <p style="margin:24px 0 0;font-size:13px;color:${NEUTROS_DE_SAIDA.suave}">
      ${escapeHtml(t.rodape)}
    </p>`,
    idioma,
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
