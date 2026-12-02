import { Resend } from "resend";

import { remetenteComNome } from "@/lib/email/remetente";
import { env } from "@/lib/env";
import { valorDaInstalacao } from "@/lib/instalacao/config";

interface SendArgs {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  tags?: { name: string; value: string }[];
  headers?: Record<string, string>;
  fromName?: string;
}

interface SendResult {
  ok: boolean;
  id?: string;
  error?: "not_configured" | "send_failed" | "rate_limited" | "dominio_nao_verificado";
  details?: string;
}

function createCustomer(key: string | null): Resend | null {
  if (!key || key.length < 10) return null;
  return new Resend(key);
}

export function fromAddress(sender: string | null, fromName?: string): string | null {
  const address = (sender ?? "").trim();
  if (address.length === 0) return null;
  if (/[<>"\r\n,;\s]/.test(address)) return null;
  return remetenteComNome(address, fromName);
}

export function classificarErroResend(
  nameLocal: string,
  messageLocal: string,
): NonNullable<SendResult["error"]> {
  if (nameLocal.toLowerCase().includes("rate")) return "rate_limited";
  if (/not verified|domain is not verified|não verificad/i.test(messageLocal)) {
    return "dominio_nao_verificado";
  }
  return "send_failed";
}

export async function sendEmail(args: SendArgs): Promise<SendResult> {
  const [keyLocal, senderLocal] = await Promise.all([
    valorDaInstalacao("RESEND_API_KEY"),
    valorDaInstalacao("RESEND_FROM_EMAIL"),
  ]);
  const client = createCustomer(keyLocal.valor);
  const from = fromAddress(senderLocal.valor, args.fromName);

  if (!client || !from) {
    if (process.env.NODE_ENV !== "production") {
      console.warn(
        "[email] envio desligado — falta RESEND_API_KEY ou RESEND_FROM_EMAIL.",
        {
          tem_chave: client !== null,
          tem_remetente: from !== null,
        },
      );
    }
    return { ok: false, error: "not_configured" };
  }

  try {
    const { data, error } = await client.emails.send({
      from,
      to: args.to,
      subject: args.subject,
      html: args.html,
      text: args.text,
      replyTo: args.replyTo,
      tags: args.tags,
      headers: args.headers,
    });

    if (error) {
      return {
        ok: false,
        error: classificarErroResend(String(error.name || ""), error.message ?? ""),
        details: error.message,
      };
    }
    return { ok: true, id: data?.id };
  } catch (err) {
    return {
      ok: false,
      error: "send_failed",
      details: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function isEmailConfigured(): Promise<boolean> {
  const [keyLocal2, senderLocal2] = await Promise.all([
    valorDaInstalacao("RESEND_API_KEY"),
    valorDaInstalacao("RESEND_FROM_EMAIL"),
  ]);
  return createCustomer(keyLocal2.valor) !== null && fromAddress(senderLocal2.valor) !== null;
}
