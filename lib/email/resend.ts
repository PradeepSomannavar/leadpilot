/** Resend wrapper. Usado por: convites de team, LGPD (export + alarme de SLA). */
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
  /**
   * Nome de exibição do remetente — a marca resolvida (`marcaDaSaida().nome`).
   * Ausente usa o endereço puro: quem não passa marca não ganha a nossa.
   */
  fromName?: string;
}

interface SendResult {
  ok: boolean;
  id?: string;
  error?: "not_configured" | "send_failed" | "rate_limited" | "dominio_nao_verificado";
  details?: string;
}

/** ⚠️ SEM memo de módulo, e a remoção é o ponto da mudança. */
function criarCliente(key: string | null): Resend | null {
  if (!key || key.length < 10) return null;
  return new Resend(key);
}

/** `null` = não há remetente utilizável. Nunca inventa um domínio nosso. */
export function fromAddress(remetente: string | null, fromName?: string): string | null {
  const endereco = (remetente ?? "").trim();
  if (endereco.length === 0) return null;
  // ⚠️ O ENDEREÇO também é entrada não confiável desde a 0341, e antes não era.
  if (/[<>"\r\n,;\s]/.test(endereco)) return null;
  return remetenteComNome(endereco, fromName);
}

/**
 * A Resend recusa domínio não verificado com uma mensagem própria, e o ramo
 * genérico `send_failed` a apagava.
 */
/**
 * O classificador de erro da Resend, EXPORTADO para a conta da organização
 * (`lib/email/resend-da-organizacao.ts`) reusar o MESMO vocabulário.
 */
export function classificarErroResend(
  nome: string,
  mensagem: string,
): NonNullable<SendResult["error"]> {
  if (nome.toLowerCase().includes("rate")) return "rate_limited";
  if (/not verified|domain is not verified|não verificad/i.test(mensagem)) {
    return "dominio_nao_verificado";
  }
  return "send_failed";
}

export async function sendEmail(args: SendArgs): Promise<SendResult> {
  // Banco acima, arquivo de instalação embaixo — a cada envio, nunca do boot.
  const [chave, remetente] = await Promise.all([
    valorDaInstalacao("RESEND_API_KEY"),
    valorDaInstalacao("RESEND_FROM_EMAIL"),
  ]);
  const client = criarCliente(chave.valor);
  const from = fromAddress(remetente.valor, args.fromName);

  if (!client || !from) {
    if (process.env.NODE_ENV !== "production") {
      console.warn(
        // Sem destinatário, assunto nem prévia: o log não é lugar de dado do cliente.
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

/**
 * Chave E remetente. Só a chave não basta: com `RESEND_FROM_EMAIL` vazio todo
 * envio devolve `not_configured`, e uma tela que dissesse "e-mail configurado" …
 */
export async function isEmailConfigured(): Promise<boolean> {
  const [chave, remetente] = await Promise.all([
    valorDaInstalacao("RESEND_API_KEY"),
    valorDaInstalacao("RESEND_FROM_EMAIL"),
  ]);
  return criarCliente(chave.valor) !== null && fromAddress(remetente.valor) !== null;
}
