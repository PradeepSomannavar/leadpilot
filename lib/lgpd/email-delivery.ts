/**
 * LGPD export email delivery — pelo transporte que a instalação tiver (SMTP ou
 * Resend; quem escolhe é `lib/email/roteador.ts`).
 */

import { createHash } from "node:crypto";

import { NEUTROS_DE_SAIDA, type MarcaDeSaida } from "@/lib/branding/saida";
import { sendEmail } from "@/lib/email/roteador";
import { citacaoDaLei, PAIS_PADRAO, type PerfilDoPais } from "@/lib/legal/perfil-do-pais";

export class EmailNotConfigured extends Error {
  constructor() {
    super("no email transport configured (neither SMTP nor Resend)");
    this.name = "EmailNotConfigured";
  }
}

export class EmailSendFailed extends Error {
  constructor(detail: string) {
    super(`email send failed: ${detail}`);
    this.name = "EmailSendFailed";
  }
}

export function hashEmail(email: string): string {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
}

interface SendArgs {
  to: string;
  requestId: string;
  signedUrl: string;
  expiresAt: Date;
  /** A marca de quem PROCESSOU a solicitação. Obrigatória — ver o cabeçalho. */
  marca: MarcaDeSaida;
  /** O país da organização decide a lei e o idioma do texto. */
  perfil: PerfilDoPais;
  /**
   * O link do `data.json` — a cópia dos dados que sobe no mesmo diretório do
   * `report.pdf` (`workers/lgpd-export-worker.ts`), já sem o que é da equipe …
   */
  signedUrlDados: string;
  /**
   * Fuso IANA da organização; só é lido fora do Brasil. A chave é obrigatória
   * (o valor pode ser `undefined`) para quem chama não a esquecer calado.
   */
  fuso: string | undefined;
}

interface Mensagem {
  subject: string;
  html: string;
  text: string;
}

export async function sendExportEmail(args: SendArgs): Promise<{ messageId: string }> {
  const shortId = args.requestId.slice(0, 8);
  const { subject, html, text } =
    args.perfil.codigo === PAIS_PADRAO
      ? mensagemDoBrasil(args, shortId)
      : mensagemForaDoBrasil(args, shortId);

  const result = await sendEmail({
    to: args.to,
    subject,
    html,
    text,
    fromName: args.marca.nome,
    tags: [
      { name: "kind", value: "lgpd_export" },
      { name: "request_short", value: shortId },
    ],
  });

  if (!result.ok) {
    if (result.error === "not_configured") {
      throw new EmailNotConfigured();
    }
    throw new EmailSendFailed(result.details ?? result.error ?? "unknown");
  }

  return { messageId: result.id ?? "unknown" };
}

/** O texto de sempre (doc 88), mais o link do arquivo de dados (doc 103, A). */
function mensagemDoBrasil(args: SendArgs, shortId: string): Mensagem {
  const orgName = escapeHtml(args.marca.nome);
  // O rótulo da citação vem do PERFIL do país, como em Portugal (issue #2344):
  // o art.
  const rotulo = args.perfil.lei?.rotuloNoDocumento ?? "Legal basis";
  const expiresFmt = args.expiresAt.toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
  });

  const subject = `Your LGPD request #${shortId}`;

  const html = `<!doctype html>
<html lang="en">
<body style="font-family:-apple-system,Helvetica,Arial,sans-serif;color:${NEUTROS_DE_SAIDA.texto};line-height:1.5;max-width:560px;margin:0 auto;padding:24px;">
  <h2 style="margin:0 0 12px;font-size:18px;">LGPD request #${shortId} processed</h2>
  <p>Hello,</p>
  <p>Your request for access to personal data (LGPD Art. 18, II) was processed by <strong>${orgName}</strong>.</p>
  <p>The full report is available for download at the link below. For security reasons, the link expires in <strong>${expiresFmt}</strong>.</p>
  <p style="margin:24px 0;">
    <a href="${escapeHtml(args.signedUrl)}" style="background:${args.marca.accent};color:${args.marca.accentFg};padding:10px 18px;border-radius:6px;text-decoration:none;display:inline-block;">Download LGPD report</a>
  </p>
  <p style="font-size:12px;color:${NEUTROS_DE_SAIDA.suave};">The copy of your personal data as a file (data.json), with the same deadline, is at <a href="${escapeHtml(args.signedUrlDados)}" style="color:inherit;">${escapeHtml(args.signedUrlDados)}</a>.</p>
  <p style="font-size:12px;color:${NEUTROS_DE_SAIDA.suave};">If you didn't request this report, ignore this email — no additional data is shared.</p>
  <p style="font-size:12px;color:${NEUTROS_DE_SAIDA.suave};">${rotulo}: LGPD Law No. 13,709/2018, Art. 18, II.</p>
</body>
</html>`;

  // O corpo em texto puro NÃO passa por `escapeHtml` — escapar aqui mostraria
  // `&amp;` ao titular numa marca como "Silva &amp; Filhos".
  const text = `LGPD request #${shortId} processed by ${args.marca.nome}.

The full report is available at:
${args.signedUrl}

The copy of your personal data as a file (data.json) is at:
${args.signedUrlDados}

Both links expire in ${expiresFmt}.

If you didn't request this report, ignore this email.
${rotulo}: LGPD Law No. 13,709/2018, Art. 18, II.`;

  return { subject, html, text };
}

/**
 * Fora do Brasil: pt-PT, sem LGPD. A linha do direito exercido só existe com
 * citação revisada — país sem revisão não cita lei nenhuma, nem a brasileira.
 */
function mensagemForaDoBrasil(args: SendArgs, shortId: string): Mensagem {
  const orgName = escapeHtml(args.marca.nome);
  const citacao = citacaoDaLei(args.perfil);
  const expiresFmt = expiraEm(args.expiresAt, args.fuso);
  const direito = citacao ? `Right exercised: access to personal data, ${citacao}.` : null;

  const subject = `Request for access to your personal data #${shortId}`;

  const html = `<!doctype html>
<html lang="en">
<body style="font-family:-apple-system,Helvetica,Arial,sans-serif;color:${NEUTROS_DE_SAIDA.texto};line-height:1.5;max-width:560px;margin:0 auto;padding:24px;">
  <h2 style="margin:0 0 12px;font-size:18px;">Request for access to your personal data #${shortId}</h2>
  <p>Hello,</p>
  <p>Your request for access to personal data was handled by <strong>${orgName}</strong>.</p>
  <p>The report is available at the link below. For security reasons, the link expires in <strong>${expiresFmt}</strong>.</p>
  <p style="margin:24px 0;">
    <a href="${escapeHtml(args.signedUrl)}" style="background:${args.marca.accent};color:${args.marca.accentFg};padding:10px 18px;border-radius:6px;text-decoration:none;display:inline-block;">Download report</a>
  </p>${args.signedUrlDados
      ? `
  <p style="font-size:12px;color:${NEUTROS_DE_SAIDA.suave};">The copy of your personal data (data.json) is at <a href="${escapeHtml(args.signedUrlDados)}" style="color:inherit;">${escapeHtml(args.signedUrlDados)}</a>.</p>`
      : ""}
  <p style="font-size:12px;color:${NEUTROS_DE_SAIDA.suave};">If you didn't make this request, ignore this email.</p>${direito ? `\n  <p style="font-size:12px;color:${NEUTROS_DE_SAIDA.suave};">${escapeHtml(direito)}</p>` : ""}
</body>
</html>`;

  const text = `Request for access to your personal data #${shortId}, handled by ${args.marca.nome}.

The report is available at:
${args.signedUrl}${args.signedUrlDados
      ? `

The copy of your personal data (data.json) is at:
${args.signedUrlDados}`
      : ""}

The link expires in ${expiresFmt}.

If you didn't make this request, ignore this email.${direito ? `\n${direito}` : ""}`;

  return { subject, html, text };
}

/**
 * O prazo do link no fuso da organização, com o NOME do fuso escrito. Um fuso
 * que o `Intl` recusa não pode derrubar a entrega ao titular:
 */
function expiraEm(quando: Date, fuso: string | undefined): string {
  const formato = (timeZone: string) =>
    quando.toLocaleString("pt-PT", { timeZone, timeZoneName: "short" });
  try {
    return formato(fuso ?? "UTC");
  } catch {
    return formato("UTC");
  }
}

/**
 * A marca deixou de ser constante e passou a vir de um campo que o operador
 * digita numa tela — então ela entra no HTML escapada.
 */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
