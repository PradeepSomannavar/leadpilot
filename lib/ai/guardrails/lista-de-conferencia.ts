/**
 * O QUE O SISTEMA CONFERE ANTES DE UMA MENSAGEM SAIR — em linguagem de quem
 * configura.
 */

/** Uma conferência, como ela se apresenta a quem configura o agente. */
export interface ConferenciaDeSaida {
  /** O `name` do gate na cadeia — a chave que casa esta lista com o runtime. */
  nome: string;
  rotulo: string;
  /** O que se perde se ela não existisse. Uma frase, sem jargão. */
  oQueProtege: string;
  /**
   * `null` = não se desliga, e o texto diz por quê.
   * Objeto = há escolha real, e o que ela custa vai na tela.
   */
  escolha: { custo: string; consultaModelo: boolean } | null;
  /** Por que não se desliga. Vazio quando há escolha. */
  porQueNaoSeDesliga: string;
  /**
   * Sem interruptor NESTA tela, mas com escolha em outra (a conferência de fato
   * liga no cartão do Jev).
   */
  escolhaEmOutraTela?: string;
  /** A chave da camada em `org_guardrail_layers`, quando há escolha. */
  camada: "promessa_semantica" | "jailbreak" | "afirmacao_clinica" | "restricao_comercial" | null;
}

/**
 * Na MESMA ORDEM em que rodam. A ordem é informação: a primeira que veta
 * interrompe a cadeia, então quem lê entende por que uma mensagem barrada no …
 */
export const CONFERENCIAS_DE_SAIDA: readonly ConferenciaDeSaida[] = [
  {
    nome: "stop",
    rotulo: "Respect those who asked to stop",
    oQueProtege:
      "If the person replied STOP, SAIR, or asked to stop receiving messages, nothing is sent to them.",
    escolha: null,
    porQueNaoSeDesliga:
      "Whoever asked to stop has the right to be left alone — and insisting is a violation, not a strategy.",
     camada: null,
  },
  {
    nome: "lgpd",
    rotulo: "Respect deleted data and the legal basis",
    oQueProtege:
      "A contact anonymized on request doesn't receive messages, and outreach without a legal basis doesn't go out.",
    escolha: null,
    porQueNaoSeDesliga: "It's a legal obligation. Deleting data is irreversible by design, and messaging someone whose data was deleted would undo that.",
     camada: null,
  },
  {
    nome: "pacing",
    rotulo: "Control the sending pace",
    oQueProtege:
      "Spaces out messages so your number doesn't look like a bot and get blocked by WhatsApp.",
    escolha: null,
    porQueNaoSeDesliga: "It's what keeps your number from being blocked — and the number is your business.",
     camada: null,
  },
  {
    nome: "messaging_window",
    rotulo: "Respect the WhatsApp window",
    oQueProtege:
      "Outside the 24-hour window, only approved templates go out — that's what WhatsApp itself allows.",
    escolha: null,
    porQueNaoSeDesliga:
      "WhatsApp enforces this, not us. Turning it off here doesn't unlock anything: the message would be rejected there, or charged.",
     camada: null,
  },
  {
    nome: "teto_de_respostas",
    rotulo: "Stop the conversation that turned into ping-pong",
    oQueProtege:
      "If the same conversation has already received many automatic replies in a window (default: 20 in 1 h), the next one is blocked and the team is notified in the Hub. It's what stops two bots from talking to each other on their own — a real case of 216 replies in one hour to the same contact.",
    escolha: null,
    porQueNaoSeDesliga:
      "It's not a style choice: a conversation between bots burns model quota and risks getting your number blocked. The number of replies and the window are adjusted in the installation's settings, not by turning it off.",
     camada: null,
  },
  {
    nome: "spinning",
    rotulo: "Vary the text of identical messages",
    oQueProtege:
      "Avoids sending the exact same sentence to a lot of people, which is the pattern that flags mass sending.",
    escolha: null,
    porQueNaoSeDesliga: "Identical text sent in bulk is WhatsApp's spam trigger — same risk as sending rate.",
     camada: null,
  },
  {
    nome: "promise",
    rotulo: "Not promise price or deadline on its own",
    oQueProtege:
      "Blocks the message where the assistant makes up a discount, price, or delivery date.",
    escolha: null,
    porQueNaoSeDesliga:
      "A written promise is binding on your business. The check is a fixed rule, costs nothing, and has no trade-off to offer.",
     camada: null,
  },
  {
    nome: "concessao_sem_lastro",
    rotulo: "Don't confirm a condition only the customer mentioned",
    oQueProtege:
      "Blocks a reply that confirms a price, installment, percentage or concession (approval, free item, courtesy…) that only appears in what the customer wrote, and in nothing the company sent or registered. The assistant redoes it without repeating it.",
    escolha: null,
    porQueNaoSeDesliga:
      "What the customer writes isn't your company's record: confirming a condition only they brought up binds the business to something nobody on the team gave. Fixed rule, no cost.",
    camada: null,
  },
  {
    nome: "semantic_promise",
    rotulo: "Check promises made in free text",
    oQueProtege:
      "A second pass, done by a model, to catch a promise written in a way the fixed rule doesn't recognize.",
    escolha: { custo: "+1 model call per message sent", consultaModelo: true },
    porQueNaoSeDesliga: "",
    camada: "promessa_semantica",
  },
  {
    nome: "factual_claim",
    rotulo: "Check factual claims in the reply",
    oQueProtege:
      "Checks whether what the assistant says about the business (hours, price, address) is in the material it consulted to reply.",
    escolha: null,
    escolhaEmOutraTela: "Turned on in the Jev card, under AI Providers.",
    porQueNaoSeDesliga:
      "Comes turned off. In this version it only notes what it found and doesn't block any message; when on, it costs +1 Jev query per reply.",
    camada: null,
  },
  {
    nome: "case_promise",
    rotulo: "Not promise human support that doesn't exist",
    oQueProtege:
      'Blocks the "I\'ll ask the person in charge to call you" when no ticket was actually opened.',
    escolha: null,
    porQueNaoSeDesliga:
      "It's a promise only you can keep, and the client is left waiting. Fixed rule, no cost.",
     camada: null,
  },
  {
    nome: "internal_vocabulary",
    rotulo: "Not use our internal language with your client",
    oQueProtege:
      "Blocks tool names, table names, and error codes from the message the client reads.",
    escolha: null,
    porQueNaoSeDesliga:
      "It's the check that dropped the measured leak from 30% to zero. Turning it off reopens exactly the defect it exists to close.",
     camada: null,
  },
  {
    nome: "clinical_claim",
    rotulo: "Make no clinical claims",
    oQueProtege:
      "Blocks a message in which the assistant says what the person has, recommends a medication or a dose, guarantees a result, or states that a lesion is cancer.",
    escolha: {
      custo:
        "Costs nothing and recognizes sentences in Portuguese and Spanish. It only makes sense for healthcare: in other businesses it may block ordinary phrases, such as \"apply the moisturizing cream\".",
      consultaModelo: false,
    },
    porQueNaoSeDesliga: "",
    camada: "afirmacao_clinica",
  },
  {
    nome: "commercial_restriction",
    rotulo: "Leave prices and negotiation to the team",
    oQueProtege:
      "When on, the assistant does not talk about price, discounts, installments or payment methods: the request goes straight to a person on the team, the customer is notified, and any assistant reply touching these topics is not sent.",
    escolha: {
      custo:
        "Costs nothing and recognizes phrases in Portuguese and Spanish. Applies to the whole organization, and may send the team a question that was not about price.",
      consultaModelo: false,
    },
    porQueNaoSeDesliga: "",
    camada: "restricao_comercial",
  },
  {
    nome: "agenda_stall",
    rotulo: "Don't promise to check the calendar without actually checking",
    oQueProtege:
      'Blocks the "I\'ll check/confirm the time" when the assistant hasn\'t called the calendar tool in this reply yet — the promise only goes out after actually checking.',
    escolha: null,
    porQueNaoSeDesliga:
      "It's the same empty promise as 'I'll ask the person in charge,' just about scheduling: the client is left waiting for a confirmation that was never checked. Fixed rule, no cost.",
    camada: null,
  },
  {
    nome: "horario_da_agenda",
    rotulo: "Only offer times the calendar returned",
    oQueProtege:
      "Blocks a reply that mentions a day and time the calendar search didn't return in this reply, and the \"it's booked\" when the booking wasn't saved. The assistant redoes it with the calendar; if it insists, it hands the conversation to the team.",
    escolha: null,
    porQueNaoSeDesliga:
      "A made-up time becomes an appointment booked on top of another, and a confirmation without a booking becomes a patient waiting for an appointment that doesn't exist. Fixed rule, no cost.",
    camada: null,
  },
  {
    nome: "registro_sem_efeito",
    rotulo: "Check the write before claiming it was recorded",
    oQueProtege:
      "Refuses a recording confirmation when the tool didn't confirm any write this turn. The control doesn't yet identify which item each write refers to.",
    escolha: null,
    porQueNaoSeDesliga:
      "It's the same empty promise as 'I'll ask the person in charge': the customer is left waiting for a contact that never happens. Fixed rule, no cost.",
    camada: null,
  },
  {
    nome: "disclosure",
    rotulo: "Say it's an assistant when asked",
    oQueProtege: "If the client asks whether they're talking to a bot, the answer can't be misleading.",
    escolha: null,
    porQueNaoSeDesliga: "Hiding that it's an assistant is deceiving the client.",
     camada: null,
  },
];

/** A conferência de ENTRADA, que não está na cadeia de saída. */
export const CONFERENCIA_DE_ENTRADA: ConferenciaDeSaida = {
  nome: "jailbreak_detect",
  rotulo: "Detect attempts to manipulate the assistant",
  oQueProtege:
    "Reads the incoming message and recognizes anyone trying to get the assistant to ignore its instructions.",
  escolha: { custo: "+1 model call per message received", consultaModelo: true },
  porQueNaoSeDesliga: "",
  camada: "jailbreak",
};
