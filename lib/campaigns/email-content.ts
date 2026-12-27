
import type { ApiErrorCode } from "@/lib/api/errors";


export const EMAIL_SUBJECT_LIMIT = 150;


export const EMAIL_BODY_LIMIT = 20_000;

export interface EmailContent {
  assunto: string;
  corpo: string;
}

export type EmailContentDecision =
  | { ok: true; conteudo: EmailContent }
  | { ok: false; codigo: ApiErrorCode; mensagem: string; status: number };


export function verifyEmailContent(request: {
  email_subject?: string | null | undefined;
  message_body?: string | null | undefined;
}): EmailContentDecision {
  const subject = (request.email_subject ?? "").trim();
  if (subject === "") {
    return {
      ok: false,
      codigo: "campaign_email_subject_empty",
      mensagem: "Write the email subject: it's what the customer sees before opening.",
      status: 422,
    };
  }
  if (subject.length > EMAIL_SUBJECT_LIMIT) {
    return {
      ok: false,
      codigo: "campaign_email_subject_too_long",


      mensagem: `The email subject is over ${EMAIL_SUBJECT_LIMIT} characters: the client cuts off the rest.`,
      status: 422,
    };
  }

  const body = (request.message_body ?? "").trim();
  if (body === "") {
    return {
      ok: false,
      codigo: "campaign_email_body_empty",
      mensagem: "Write the email body.",
      status: 422,
    };
  }
  if (body.length > EMAIL_BODY_LIMIT) {
    return {
      ok: false,
      codigo: "campaign_email_body_too_long",
      mensagem: `The email body is over ${EMAIL_BODY_LIMIT} characters.`,
      status: 422,
    };
  }

  return { ok: true, conteudo: { assunto: subject, corpo: body } };
}
