/** O TEXTO DO AVISO `event_dead` — um texto, os DOIS drenos que desistem. */

/**
 * O rótulo que separa o que a pessoa lê do que o suporte precisa. Um só, para
 * todo aviso que carrega detalhe técnico dizer isso do mesmo jeito.
 */
export const DETALHE_TECNICO = "Technical detail, for whoever provides support:";

export interface EventoMorto {
  eventType: string;
  /** Quantas vezes o evento foi tentado, contando a que o matou. Zero: a entrada passou da janela sem ser tentada. */
  tentativas: number;
  motivo: string;
  /**
   * O que deixou de acontecer, dito por quem opera. Sem isto o título cai no
   * genérico — o dreno de handlers não sabe traduzir cada tipo que carrega.
   */
  efeito?: { titulo: string; consequencia: string; rearme: string };
}

export type EfeitoDoEvento = NonNullable<EventoMorto["efeito"]>;

/**
 * O despacho da IA que morreu — a família que nenhum outro aviso pode esconder.
 * O `titulo` é a chave do dedupe dos DOIS drenos:
 */
export const IA_QUE_NAO_RESPONDEU = {
  titulo: "The AI stopped replying to a customer message",
  consequencia:
    "A customer wrote and the AI didn't reply; if they don't write again, the conversation goes unanswered. Open the Inbox and reply to the conversations that are waiting.",
  rearme:
    "While this warning is open, other AI replies that stop trying don't open a new warning: once the cause is fixed, mark it as resolved to be notified again.",
} as const;

/** A mensagem do cliente que o banco não conseguiu gravar — a terceira família. */
export const MENSAGEM_QUE_NAO_ENTROU = {
  titulo: "A WhatsApp message didn't make it into the CRM",
  consequencia:
    "A customer sent a message, but the database was unavailable and it couldn't be saved, even after several attempts. It doesn't appear in the Inbox and the AI didn't reply to it: check the conversations received at that time on the number's phone and reply there.",
  rearme:
    "While this warning is open, other messages that also don't come in don't open a new warning: after checking, mark it as resolved to be notified again.",
} as const;

/**
 * A mensagem do NÚMERO OFICIAL que o reprocessamento não conseguiu gravar — a
 * quarta família, irmã da terceira.
 */
export const MENSAGEM_DO_NUMERO_OFICIAL_QUE_NAO_ENTROU = {
  titulo: "A message to the official number didn't make it into the CRM",
  consequencia:
    "A customer wrote to the official number, but the message couldn't be saved, even after several attempts. It doesn't appear in the Inbox and the AI didn't reply to it: check the conversations from that time in the number's provider dashboard and reply there.",
  rearme:
    "While this warning is open, other messages to the official number that also don't come in don't open a new warning: after checking, mark it as resolved to be notified again.",
} as const;

/**
 * A mensagem do NÚMERO OFICIAL que entrou, mas cuja ingestão parou no meio e passou
 * da janela de retomada: a quinta família.
 */
export const MENSAGEM_DO_NUMERO_OFICIAL_SEM_ATENDIMENTO = {
  titulo: "A message to the official number was left unhandled",
  consequencia:
    "A customer wrote to the official number and the message is in the Inbox, but its processing stopped halfway and the deadline to resume it passed. The AI won't reply to this message and no deal comes from it: check the conversations from that time and reply there.",
  rearme:
    "While this warning is open, other messages in the same situation don't open a new warning: after checking, mark it as resolved to be notified again.",
} as const;

/** O aviso da quarta ou da quinta família: o que aconteceu e o que fazer primeiro, o técnico no fim. */
export function avisoDaMensagemDoNumeroOficial(
  evento: { eventType: string; tentativas: number; motivo: string },
  efeito: EfeitoDoEvento = MENSAGEM_DO_NUMERO_OFICIAL_QUE_NAO_ENTROU,
): { title: string; body: string } {
  return avisoDeEventoMorto({ ...evento, efeito });
}

export const TITULO_GENERICO = "An automatic task stopped trying";

const CONSEQUENCIA_GENERICA =
  "An automatic system task failed and stopped trying: what it was going to do didn't happen, and won't be tried again.";

const REARME_GENERICO =
  "While this warning is open, other automatic tasks that stop trying don't open a new warning (an AI that stops replying to a customer opens its own): once the cause is fixed, mark it as resolved to be notified again.";

function contagemDeTentativas(n: number): string {
  if (n === 0) return "no attempt";
  return n === 1 ? "1 tentativa" : `${n} tentativas`;
}

export function avisoDeEventoMorto(evento: EventoMorto): { title: string; body: string } {
  return {
    title: evento.efeito?.titulo ?? TITULO_GENERICO,
    body:
      `${evento.efeito?.consequencia ?? CONSEQUENCIA_GENERICA} ` +
      `${evento.efeito?.rearme ?? REARME_GENERICO} ` +
      `${DETALHE_TECNICO} evento ${evento.eventType}, ${contagemDeTentativas(evento.tentativas)}; ` +
      `motivo: ${evento.motivo.slice(0, 400)}`,
  };
}
