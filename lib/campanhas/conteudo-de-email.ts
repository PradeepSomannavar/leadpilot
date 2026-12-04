
import type { ApiErrorCode } from "@/lib/api/errors";


export const LIMITE_DO_ASSUNTO_DO_EMAIL = 150;


export const LIMITE_DO_CORPO_DO_EMAIL = 20_000;

export interface ConteudoDeEmail {
  assunto: string;
  corpo: string;
}

export type DecisaoDoConteudoDeEmail =
  | { ok: true; conteudo: ConteudoDeEmail }
  | { ok: false; codigo: ApiErrorCode; mensagem: string; status: number };


export function conferirConteudoDeEmail(request: {
  email_subject?: string | null | undefined;
  message_body?: string | null | undefined;
}): DecisaoDoConteudoDeEmail {
  const subject = (request.email_subject ?? "").trim();
  if (subject === "") {
    return {
      ok: false,
      codigo: "campanha_email_assunto_vazio",
      mensagem: "Write the email subject: it's what the customer sees before opening.",
      status: 422,
    };
  }
  if (subject.length > LIMITE_DO_ASSUNTO_DO_EMAIL) {
    return {
      ok: false,
      codigo: "campanha_email_assunto_longo",


      mensagem: `The email subject is over ${LIMITE_DO_ASSUNTO_DO_EMAIL} characters: the client cuts off the rest.`,
      status: 422,
    };
  }

  const body = (request.message_body ?? "").trim();
  if (body === "") {
    return {
      ok: false,
      codigo: "campanha_email_corpo_vazio",
      mensagem: "Write the email body.",
      status: 422,
    };
  }
  if (body.length > LIMITE_DO_CORPO_DO_EMAIL) {
    return {
      ok: false,
      codigo: "campanha_email_corpo_longo",
      mensagem: `The email body is over ${LIMITE_DO_CORPO_DO_EMAIL} characters.`,
      status: 422,
    };
  }

  return { ok: true, conteudo: { assunto: subject, corpo: body } };
}
