

import { createHash } from "node:crypto";

import { OUTPUT_NEUTRALS, type OutputBranding } from "@/lib/branding/saida";
import { sendEmail } from "@/lib/email/roteador";
import { lawCitation, DEFAULT_COUNTRY, type CountryProfile } from "@/lib/legal/perfil-do-pais";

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

  marca: OutputBranding;

  perfil: CountryProfile;

  signedUrlDados: string;

  fuso: string | undefined;
}

interface Message {
  subject: string;
  html: string;
  text: string;
}

export async function sendExportEmail(args: SendArgs): Promise<{ messageId: string }> {
  const shortId = args.requestId.slice(0, 8);
  const { subject, html, text } =
    args.perfil.codigo === DEFAULT_COUNTRY
      ? brazilMessage(args, shortId)
      : outsideBrazilMessage(args, shortId);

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


function brazilMessage(args: SendArgs, shortId: string): Message {
  const orgName = escapeHtml(args.marca.nome);


  const label = args.perfil.lei?.rotuloNoDocumento ?? "Legal basis";
  const expiresFmt = args.expiresAt.toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
  });

  const subject = `Your LGPD request #${shortId}`;

  const html = `<!doctype html>
<html lang="en">
<body style="font-family:-apple-system,Helvetica,Arial,sans-serif;color:${OUTPUT_NEUTRALS.texto};line-height:1.5;max-width:560px;margin:0 auto;padding:24px;">
  <h2 style="margin:0 0 12px;font-size:18px;">LGPD request #${shortId} processed</h2>
  <p>Hello,</p>
  <p>Your request for access to personal data (LGPD Art. 18, II) was processed by <strong>${orgName}</strong>.</p>
  <p>The full report is available for download at the link below. For security reasons, the link expires in <strong>${expiresFmt}</strong>.</p>
  <p style="margin:24px 0;">
    <a href="${escapeHtml(args.signedUrl)}" style="background:${args.marca.accent};color:${args.marca.accentFg};padding:10px 18px;border-radius:6px;text-decoration:none;display:inline-block;">Download LGPD report</a>
  </p>
  <p style="font-size:12px;color:${OUTPUT_NEUTRALS.suave};">The copy of your personal data as a file (data.json), with the same deadline, is at <a href="${escapeHtml(args.signedUrlDados)}" style="color:inherit;">${escapeHtml(args.signedUrlDados)}</a>.</p>
  <p style="font-size:12px;color:${OUTPUT_NEUTRALS.suave};">If you didn't request this report, ignore this email — no additional data is shared.</p>
  <p style="font-size:12px;color:${OUTPUT_NEUTRALS.suave};">${label}: LGPD Law No. 13,709/2018, Art. 18, II.</p>
</body>
</html>`;



  const text = `LGPD request #${shortId} processed by ${args.marca.nome}.

The full report is available at:
${args.signedUrl}

The copy of your personal data as a file (data.json) is at:
${args.signedUrlDados}

Both links expire in ${expiresFmt}.

If you didn't request this report, ignore this email.
${label}: LGPD Law No. 13,709/2018, Art. 18, II.`;

  return { subject, html, text };
}


function outsideBrazilMessage(args: SendArgs, shortId: string): Message {
  const orgName = escapeHtml(args.marca.nome);
  const citation = lawCitation(args.perfil);
  const expiresFmt = expiresIn(args.expiresAt, args.fuso);
  const right = citation ? `Right exercised: access to personal data, ${citation}.` : null;

  const subject = `Request for access to your personal data #${shortId}`;

  const html = `<!doctype html>
<html lang="en">
<body style="font-family:-apple-system,Helvetica,Arial,sans-serif;color:${OUTPUT_NEUTRALS.texto};line-height:1.5;max-width:560px;margin:0 auto;padding:24px;">
  <h2 style="margin:0 0 12px;font-size:18px;">Request for access to your personal data #${shortId}</h2>
  <p>Hello,</p>
  <p>Your request for access to personal data was handled by <strong>${orgName}</strong>.</p>
  <p>The report is available at the link below. For security reasons, the link expires in <strong>${expiresFmt}</strong>.</p>
  <p style="margin:24px 0;">
    <a href="${escapeHtml(args.signedUrl)}" style="background:${args.marca.accent};color:${args.marca.accentFg};padding:10px 18px;border-radius:6px;text-decoration:none;display:inline-block;">Download report</a>
  </p>${args.signedUrlDados
      ? `
  <p style="font-size:12px;color:${OUTPUT_NEUTRALS.suave};">The copy of your personal data (data.json) is at <a href="${escapeHtml(args.signedUrlDados)}" style="color:inherit;">${escapeHtml(args.signedUrlDados)}</a>.</p>`
      : ""}
  <p style="font-size:12px;color:${OUTPUT_NEUTRALS.suave};">If you didn't make this request, ignore this email.</p>${right ? `\n  <p style="font-size:12px;color:${OUTPUT_NEUTRALS.suave};">${escapeHtml(right)}</p>` : ""}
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

If you didn't make this request, ignore this email.${right ? `\n${right}` : ""}`;

  return { subject, html, text };
}


function expiresIn(when: Date, timezone: string | undefined): string {
  const format = (timeZone: string) =>
    when.toLocaleString("pt-PT", { timeZone, timeZoneName: "short" });
  try {
    return format(timezone ?? "UTC");
  } catch {
    return format("UTC");
  }
}


function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
