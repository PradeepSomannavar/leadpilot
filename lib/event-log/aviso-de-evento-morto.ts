


export const DETALHE_TECNICO = "Technical detail, for whoever provides support:";

export interface EventoMorto {
  eventType: string;

  tentativas: number;
  motivo: string;

  efeito?: { titulo: string; consequencia: string; rearme: string };
}

export type EfeitoDoEvento = NonNullable<EventoMorto["efeito"]>;


export const IA_QUE_NAO_RESPONDEU = {
  titulo: "The AI stopped replying to a customer message",
  consequencia:
    "A customer wrote and the AI didn't reply; if they don't write again, the conversation goes unanswered. Open the Inbox and reply to the conversations that are waiting.",
  rearme:
    "While this warning is open, other AI replies that stop trying don't open a new warning: once the cause is fixed, mark it as resolved to be notified again.",
} as const;


export const MENSAGEM_QUE_NAO_ENTROU = {
  titulo: "A WhatsApp message didn't make it into the CRM",
  consequencia:
    "A customer sent a message, but the database was unavailable and it couldn't be saved, even after several attempts. It doesn't appear in the Inbox and the AI didn't reply to it: check the conversations received at that time on the number's phone and reply there.",
  rearme:
    "While this warning is open, other messages that also don't come in don't open a new warning: after checking, mark it as resolved to be notified again.",
} as const;


export const MENSAGEM_DO_NUMERO_OFICIAL_QUE_NAO_ENTROU = {
  titulo: "A message to the official number didn't make it into the CRM",
  consequencia:
    "A customer wrote to the official number, but the message couldn't be saved, even after several attempts. It doesn't appear in the Inbox and the AI didn't reply to it: check the conversations from that time in the number's provider dashboard and reply there.",
  rearme:
    "While this warning is open, other messages to the official number that also don't come in don't open a new warning: after checking, mark it as resolved to be notified again.",
} as const;


export const MENSAGEM_DO_NUMERO_OFICIAL_SEM_ATENDIMENTO = {
  titulo: "A message to the official number was left unhandled",
  consequencia:
    "A customer wrote to the official number and the message is in the Inbox, but its processing stopped halfway and the deadline to resume it passed. The AI won't reply to this message and no deal comes from it: check the conversations from that time and reply there.",
  rearme:
    "While this warning is open, other messages in the same situation don't open a new warning: after checking, mark it as resolved to be notified again.",
} as const;


export function avisoDaMensagemDoNumeroOficial(
  event: { eventType: string; tentativas: number; motivo: string },
  effect: EfeitoDoEvento = MENSAGEM_DO_NUMERO_OFICIAL_QUE_NAO_ENTROU,
): { title: string; body: string } {
  return avisoDeEventoMorto({ ...event, efeito: effect });
}

export const TITULO_GENERICO = "An automatic task stopped trying";

const CONSEQUENCE_GENERIC =
  "An automatic system task failed and stopped trying: what it was going to do didn't happen, and won't be tried again.";

const REARMING_GENERIC =
  "While this warning is open, other automatic tasks that stop trying don't open a new warning (an AI that stops replying to a customer opens its own): once the cause is fixed, mark it as resolved to be notified again.";

function countOfAttempts(n: number): string {
  if (n === 0) return "no attempt";
  return n === 1 ? "1 tentativa" : `${n} tentativas`;
}

export function avisoDeEventoMorto(eventLocal: EventoMorto): { title: string; body: string } {
  return {
    title: eventLocal.efeito?.titulo ?? TITULO_GENERICO,
    body:
      `${eventLocal.efeito?.consequencia ?? CONSEQUENCE_GENERIC} ` +
      `${eventLocal.efeito?.rearme ?? REARMING_GENERIC} ` +
      `${DETALHE_TECNICO} evento ${eventLocal.eventType}, ${countOfAttempts(eventLocal.tentativas)}; ` +
      `motivo: ${eventLocal.motivo.slice(0, 400)}`,
  };
}
