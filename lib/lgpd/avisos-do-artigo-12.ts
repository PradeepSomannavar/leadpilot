
import { NEUTROS_DE_SAIDA, type MarcaDeSaida } from "@/lib/branding/saida";
import { sendEmail } from "@/lib/email/roteador";
import { citacaoDaLei, type PerfilDoPais } from "@/lib/legal/perfil-do-pais";
import { EmailNotConfigured, EmailSendFailed } from "@/lib/lgpd/email-delivery";

export class MotivoObrigatorio extends Error {
  constructor() {
    super("the refusal or extension notice under Art. 12 requires the written reason");
    this.name = "MotivoObrigatorio";
  }
}


export type DesfechoDoPedido = "apagamento" | "recusa" | "prorrogacao";

export interface AvisoArt12 {
  desfecho: DesfechoDoPedido;

  requestId: string;

  marca: MarcaDeSaida;

  perfil: PerfilDoPais;

  motivo?: string | null;

  novaData?: Date | null;

  prazoDeUmMes: Date;

  recebidoEm: Date;

  agora?: Date;

  fuso?: string | undefined;
}

export interface TextoDoAviso {
  subject: string;
  html: string;
  text: string;
}


export function prazoDeUmMes(receivedIn: Date): Date {
  const end = new Date(receivedIn.getTime());
  end.setUTCMonth(end.getUTCMonth() + 1);
  return end;
}


export function dentroDoPrazoDeUmMes(receivedIn: Date, now: Date = new Date()): boolean {
  const end = prazoDeUmMes(receivedIn);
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

const REASONS_REQUIRED: ReadonlySet<DesfechoDoPedido> = new Set(["recusa", "prorrogacao"]);


function reasonRead(notice: AvisoArt12): string | null {
  const raw = (notice.motivo ?? "").trim();
  return raw === "" ? null : raw;
}


function labelOfBaseLegal(profile: PerfilDoPais): string {
  void profile;
  return "Right exercised";
}


function rowOfBaseLegal(profile: PerfilDoPais): string | null {
  const citation = citacaoDaLei(profile);
  return citation ? `${labelOfBaseLegal(profile)}: ${citation}.` : null;
}


export function montarAvisoArt12(notice: AvisoArt12): TextoDoAviso {
  const reason = reasonRead(notice);
  if (REASONS_REQUIRED.has(notice.desfecho) && reason === null) {
    throw new MotivoObrigatorio();
  }

  const shortId = notice.requestId.slice(0, 8);
  return message(notice, shortId, escapeHtml(notice.marca.nome), reason);
}


function message(
  notice: AvisoArt12,
  shortId: string,
  orgName: string,
  reason: string | null,
): TextoDoAviso {
  const base = rowOfBaseLegal(notice.perfil);
  const deadlineFmt = dateWithTimezone(notice.prazoDeUmMes, notice.fuso);
  const receivedFmt = dateWithTimezone(notice.recebidoEm, notice.fuso);

  const inside = dentroDoPrazoDeUmMes(notice.recebidoEm, notice.agora ?? new Date());

  const rows: Record<DesfechoDoPedido, { subject: string; bloco: string[] }> = {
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
  if (base) extras.push(`  <p style="font-size:12px;color:${NEUTROS_DE_SAIDA.suave};">${escapeHtml(base)}</p>`);
  const body = `${chosen.bloco.join("\n")}
${extras.join("\n")}
  <p style="font-size:12px;color:${NEUTROS_DE_SAIDA.suave};">If you didn't make this request, ignore this email — no action is needed.</p>
  <p style="font-size:12px;color:${NEUTROS_DE_SAIDA.suave};">PEDIDO:${shortId}</p>`;

  return {
    subject: chosen.subject,
    html: `<!doctype html>
<html lang="en">
<body style="font-family:-apple-system,Helvetica,Arial,sans-serif;color:${NEUTROS_DE_SAIDA.texto};line-height:1.5;max-width:560px;margin:0 auto;padding:24px;">
  <p>Hello,</p>
${body}
</body>
</html>`,
    text: textPlain(notice, shortId, notice.marca.nome, reason, inside),
  };
}


function textPlain(
  notice: AvisoArt12,
  shortId: string,
  brand: string,
  reason: string | null,
  inside: boolean,
): string {
  const deadlineFmt = dateWithTimezone(notice.prazoDeUmMes, notice.fuso);
  const header = `Personal data request #${shortId}, handled by ${brand}.`;
  const body: Record<DesfechoDoPedido, string[]> = {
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


export async function sendAvisoArt12(notice: AvisoArt12, to: string): Promise<{ messageId: string }> {
  const { subject, html, text } = montarAvisoArt12(notice);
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
