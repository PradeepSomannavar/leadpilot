
import { OUTPUT_NEUTRALS, type OutputBranding } from "@/lib/branding/saida";
import { sendEmail } from "@/lib/email/roteador";
import { lawCitation, type CountryProfile } from "@/lib/legal/perfil-do-pais";
import { EmailNotConfigured, EmailSendFailed } from "@/lib/lgpd/email-delivery";

export class RequiredReason extends Error {
  constructor() {
    super("the refusal or extension notice under Art. 12 requires the written reason");
    this.name = "MotivoObrigatorio";
  }
}


export type RequestOutcome = "apagamento" | "recusa" | "prorrogacao";

export interface Art12Notice {
  desfecho: RequestOutcome;

  requestId: string;

  marca: OutputBranding;

  perfil: CountryProfile;

  motivo?: string | null;

  novaData?: Date | null;

  prazoDeUmMes: Date;

  recebidoEm: Date;

  agora?: Date;

  fuso?: string | undefined;
}

export interface NoticeText {
  subject: string;
  html: string;
  text: string;
}


export function oneMonthDeadline(receivedIn: Date): Date {
  const end = new Date(receivedIn.getTime());
  end.setUTCMonth(end.getUTCMonth() + 1);
  return end;
}


export function withinOneMonthDeadline(receivedIn: Date, now: Date = new Date()): boolean {
  const end = oneMonthDeadline(receivedIn);
  const endOfDay = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate() + 1) - 1;
  return now.getTime() <= endOfDay;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}


function dateWithTimezone(when: Date, timezone: string | undefined): string {
  const format = (timeZone: string) => when.toLocaleDateString("pt-PT", { timeZone, timeZoneName: "short" });
  try {
    return format(timezone ?? "UTC");
  } catch {
    return format("UTC");
  }
}

const REASONS_REQUIRED: ReadonlySet<RequestOutcome> = new Set(["recusa", "prorrogacao"]);


function reasonRead(notice: Art12Notice): string | null {
  const raw = (notice.motivo ?? "").trim();
  return raw === "" ? null : raw;
}


function labelOfBaseLegal(profile: CountryProfile): string {
  void profile;
  return "Right exercised";
}


function rowOfBaseLegal(profile: CountryProfile): string | null {
  const citation = lawCitation(profile);
  return citation ? `${labelOfBaseLegal(profile)}: ${citation}.` : null;
}


export function buildArt12Notice(notice: Art12Notice): NoticeText {
  const reason = reasonRead(notice);
  if (REASONS_REQUIRED.has(notice.desfecho) && reason === null) {
    throw new RequiredReason();
  }

  const shortId = notice.requestId.slice(0, 8);
  return message(notice, shortId, escapeHtml(notice.marca.nome), reason);
}


function message(
  notice: Art12Notice,
  shortId: string,
  orgName: string,
  reason: string | null,
): NoticeText {
  const base = rowOfBaseLegal(notice.perfil);
  const deadlineFmt = dateWithTimezone(notice.prazoDeUmMes, notice.fuso);
  const receivedFmt = dateWithTimezone(notice.recebidoEm, notice.fuso);

  const inside = withinOneMonthDeadline(notice.recebidoEm, notice.agora ?? new Date());

  const rows: Record<RequestOutcome, { subject: string; bloco: string[] }> = {
    apagamento: {
      subject: `Your personal data request was fulfilled #${shortId}`,
      bloco: [
        `  <p>Your request to erase personal data was fulfilled by <strong>${orgName}</strong>: the contact, the conversation and the support history we had about you were irreversibly deleted.</p>`,
        "  <p>What remains doesn't identify you: what's left is statistical and operational, without name, phone, email or document.</p>",
        inside
          ? `  <p>Fulfilled within one month of receipt (by ${deadlineFmt}), as the law requires for erasure.</p>`
          : `  <p>The one-month period from receipt ended on ${deadlineFmt}; this notice follows the fulfillment of the request.</p>`,
      ],
    },
    recusa: {
      subject: `Your personal data request was not fulfilled #${shortId}`,
      bloco: [
        `  <p>Your personal data request, received on ${receivedFmt}, <strong>was not fulfilled</strong> by <strong>${orgName}</strong>.</p>`,
        `  <p><strong>Reason:</strong> ${escapeHtml(reason ?? "")}</p>`,
        `  <p>This notice follows the one-month period from receipt (by ${deadlineFmt}), as the law requires for a refusal.</p>`,
      ],
    },
    prorrogacao: {
      subject: `Your personal data request was extended #${shortId}`,
      bloco: [
        `  <p>Your personal data request, received on ${receivedFmt}, is still being processed by <strong>${orgName}</strong> and was extended.</p>`,
        `  <p><strong>Reason for the extension:</strong> ${escapeHtml(reason ?? "")}</p>`,
        `  <p>The reply must be sent by ${dateWithTimezone(notice.novaData ?? notice.prazoDeUmMes, notice.fuso)}. The extension is communicated within one month of receipt (by ${deadlineFmt}).</p>`,
      ],
    },
  };

  const chosen = rows[notice.desfecho];
  const extras: string[] = [];
  if (base) extras.push(`  <p style="font-size:12px;color:${OUTPUT_NEUTRALS.suave};">${escapeHtml(base)}</p>`);
  const body = `${chosen.bloco.join("\n")}
${extras.join("\n")}
  <p style="font-size:12px;color:${OUTPUT_NEUTRALS.suave};">If you didn't make this request, ignore this email — no action is needed.</p>
  <p style="font-size:12px;color:${OUTPUT_NEUTRALS.suave};">PEDIDO:${shortId}</p>`;

  return {
    subject: chosen.subject,
    html: `<!doctype html>
<html lang="en">
<body style="font-family:-apple-system,Helvetica,Arial,sans-serif;color:${OUTPUT_NEUTRALS.texto};line-height:1.5;max-width:560px;margin:0 auto;padding:24px;">
  <p>Hello,</p>
${body}
</body>
</html>`,
    text: textPlain(notice, shortId, notice.marca.nome, reason, inside),
  };
}


function textPlain(
  notice: Art12Notice,
  shortId: string,
  brand: string,
  reason: string | null,
  inside: boolean,
): string {
  const deadlineFmt = dateWithTimezone(notice.prazoDeUmMes, notice.fuso);
  const header = `Personal data request #${shortId}, handled by ${brand}.`;
  const body: Record<RequestOutcome, string[]> = {
    apagamento: [
      "Your request to erase personal data was fulfilled: your data was irreversibly deleted — the contact, the conversation and the support history.",
      inside
        ? `Your request was fulfilled within one month of receipt (by ${deadlineFmt}).`
        : `The one-month period from receipt ended on ${deadlineFmt}; this notice follows the fulfillment of the request.`,
    ],
    recusa: [
      `Your request was NOT fulfilled. Reason: ${reason ?? ""}`,
      `Notice sent within one month of receipt (by ${deadlineFmt}).`,
    ],
    prorrogacao: [
      `Your request is still being processed and was extended. Reason: ${reason ?? ""}`,
      `Reply expected by ${dateWithTimezone(notice.novaData ?? notice.prazoDeUmMes, notice.fuso)}; extension communicated within one month (by ${deadlineFmt}).`,
    ],
  };
  const cit = rowOfBaseLegal(notice.perfil);
  return [header, "", ...body[notice.desfecho], "", cit ?? ""].filter(Boolean).join("\n");
}


export async function sendArt12Notice(notice: Art12Notice, to: string): Promise<{ messageId: string }> {
  const { subject, html, text } = buildArt12Notice(notice);
  const shortId = notice.requestId.slice(0, 8);

  const result = await sendEmail({
    to,
    subject,
    html,
    text,
    fromName: notice.marca.nome,
    tags: [
      { name: "kind", value: `lgpd_art12_${notice.desfecho}` },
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
