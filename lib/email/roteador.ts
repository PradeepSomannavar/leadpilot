import { getSmtpConfig } from "@/lib/email/config";
import { isEmailConfigured as resendConfigurada, sendEmail as enviarPelaResend } from "@/lib/email/resend";
import { isSmtpConfigured, sendEmail as enviarPorSmtp } from "@/lib/email/smtp";

export type EmailTransport = "smtp" | "resend";

export type EmailDeliveryError =
  | "not_configured"
  | "send_failed"
  | "rate_limited"
  | "sender_rejected"
  | "dominio_nao_verificado";

export interface EmailSendResult {
  ok: boolean;
  id?: string;
  error?: EmailDeliveryError;
  details?: string;
  via?: EmailTransport;
}

interface SendArgs {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  fromName?: string;
  tags?: { name: string; value: string }[];
  headers?: Record<string, string>;
}

export async function emailTransport(): Promise<EmailTransport> {
  return isSmtpConfigured(await getSmtpConfig()) ? "smtp" : "resend";
}

export async function emailConfigured(): Promise<boolean> {
  return (await emailTransport()) === "smtp" ? true : await resendConfigurada();
}

export async function currentTransport(): Promise<EmailTransport | "nenhum"> {
  if ((await emailTransport()) === "smtp") return "smtp";
  return (await resendConfigurada()) ? "resend" : "nenhum";
}

export async function sendEmail(args: SendArgs): Promise<EmailSendResult> {
  const via = await emailTransport();
  const result = via === "smtp" ? await enviarPorSmtp(args) : await enviarPelaResend(args);
  return { ...result, via };
}
