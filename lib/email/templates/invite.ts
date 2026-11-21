/**
 * Convite de time, sem React Email. Devolve subject/html/text.
 * Estilo inline apenas (compatibilidade com cliente de
 */
import { rotuloDoPapel } from "@/lib/auth/types";
import { NEUTROS_DE_SAIDA, type MarcaDeSaida } from "@/lib/branding/saida";
import { traduzir } from "@/lib/i18n/dicionario";
import { IDIOMA_PADRAO, type Idioma } from "@/lib/i18n/idiomas";

import { estruturaDeEmail } from "./estrutura";
import { preencher } from "./texto";

export interface InviteEmailOptions {
  inviterName: string;
  orgName: string;
  acceptUrl: string;
  role: string;
  expiresAt: Date;
  /** A marca de quem convidou. Obrigatória — sem ela o e-mail não tem dono. */
  marca: MarcaDeSaida;
  /** O idioma de quem recebe. Sem ele, `pt-BR` — o comportamento de antes. */
  idioma?: Idioma;
}

export function buildInviteEmail(opts: InviteEmailOptions): {
  subject: string;
  html: string;
  text: string;
} {
  const idioma = opts.idioma ?? IDIOMA_PADRAO;
  const t = (texto: string, valores: Readonly<Record<string, string>> = {}) =>
    preencher(traduzir(texto, idioma), valores);

  const expiresStr = opts.expiresAt.toLocaleString(idioma, {
    timeZone: "America/Sao_Paulo",
  });
  const marca = opts.marca.nome;
  const subject = t("{convidador} invited you to {organizacao} on {marca}", {
    convidador: opts.inviterName,
    organizacao: opts.orgName,
    marca,
  });

  // O papel pelo NOME (« Atendente »), não pelo código (« agent »): o convite dizia
  // « convidou você como agent » em toda instalação.
  const papel = traduzir(rotuloDoPapel(opts.role), idioma);

  const html = estruturaDeEmail(
    opts.marca,
    `    <h1 style="font-size:22px;line-height:1.3;margin:0 0 16px;color:${NEUTROS_DE_SAIDA.texto}">
      ${escapeHtml(t("You've been invited to {organizacao}", { organizacao: opts.orgName }))}
    </h1>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.5">
      ${escapeHtml(t("{convidador} invited you as", { convidador: opts.inviterName }))}
      <strong>${escapeHtml(papel)}</strong> ${escapeHtml(t("on {marca}.", { marca }))}
    </p>
    <p style="margin:24px 0">
      <a href="${escapeHtml(opts.acceptUrl)}" style="display:inline-block;padding:12px 24px;background:${opts.marca.accent};color:${opts.marca.accentFg};border-radius:6px;text-decoration:none;font-weight:600">
        ${escapeHtml(t("Accept invitation"))}
      </a>
    </p>
    <p style="margin:0 0 8px;font-size:13px;color:${NEUTROS_DE_SAIDA.suave}">
      ${escapeHtml(t("Or copy and paste this link into your browser:"))}<br>
      <span style="word-break:break-all;color:${opts.marca.accent}">${escapeHtml(opts.acceptUrl)}</span>
    </p>
    <p style="margin:24px 0 0;font-size:13px;color:${NEUTROS_DE_SAIDA.suave}">
      ${escapeHtml(t("This link expires in"))} <strong>${expiresStr}</strong>. ${escapeHtml(t("If you weren't expecting this invitation, you can ignore it."))}
    </p>`,
    idioma,
  );

  const text = [
    t("You've been invited to {organizacao} as {papel} on {marca}.", {
      organizacao: opts.orgName,
      papel,
      marca,
    }),
    "",
    t("Accept: {url}", { url: opts.acceptUrl }),
    "",
    t("Expires on {data}.", { data: expiresStr }),
  ].join("\n");

  return { subject, html, text };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
