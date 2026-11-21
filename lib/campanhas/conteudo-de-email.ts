/**
 * O CONTEÚDO DE UM E-MAIL DE CAMPANHA (#3441, fatia E2a): assunto e corpo, com
 * limite e motivo explícito.
 */
import type { ApiErrorCode } from "@/lib/api/errors";

/** O que cabe na linha de assunto sem o cliente cortar. */
export const LIMITE_DO_ASSUNTO_DO_EMAIL = 150;

/** Uma lauda de texto — muito acima de um e-mail de campanha útil. */
export const LIMITE_DO_CORPO_DO_EMAIL = 20_000;

export interface ConteudoDeEmail {
  assunto: string;
  corpo: string;
}

export type DecisaoDoConteudoDeEmail =
  | { ok: true; conteudo: ConteudoDeEmail }
  | { ok: false; codigo: ApiErrorCode; mensagem: string; status: number };

/** Confere assunto e corpo de um e-mail de campanha. */
export function conferirConteudoDeEmail(pedido: {
  email_subject?: string | null | undefined;
  message_body?: string | null | undefined;
}): DecisaoDoConteudoDeEmail {
  const assunto = (pedido.email_subject ?? "").trim();
  if (assunto === "") {
    return {
      ok: false,
      codigo: "campanha_email_assunto_vazio",
      mensagem: "Write the email subject: it's what the customer sees before opening.",
      status: 422,
    };
  }
  if (assunto.length > LIMITE_DO_ASSUNTO_DO_EMAIL) {
    return {
      ok: false,
      codigo: "campanha_email_assunto_longo",
      // A frase sai com o número já escrito: a chave do dicionário carrega o
      // mesmo texto (PT e ES), e mudar o limite exige mudar os três.
      mensagem: `The email subject is over ${LIMITE_DO_ASSUNTO_DO_EMAIL} characters: the client cuts off the rest.`,
      status: 422,
    };
  }

  const corpo = (pedido.message_body ?? "").trim();
  if (corpo === "") {
    return {
      ok: false,
      codigo: "campanha_email_corpo_vazio",
      mensagem: "Write the email body.",
      status: 422,
    };
  }
  if (corpo.length > LIMITE_DO_CORPO_DO_EMAIL) {
    return {
      ok: false,
      codigo: "campanha_email_corpo_longo",
      mensagem: `The email body is over ${LIMITE_DO_CORPO_DO_EMAIL} characters.`,
      status: 422,
    };
  }

  return { ok: true, conteudo: { assunto, corpo } };
}
