/**
 * O QUE O SISTEMA CONFERE ANTES DE UMA MENSAGEM SAIR — em linguagem de quem
 * configura.
 *
 * ## Por que esta lista existe
 *
 * A cadeia de conferências roda em `lib/agent-engine/guardrails/before-send.ts` e
 * é boa: dez verificações, veto instrutivo, trace por linha. Só que o dono do
 * negócio **não sabia que ela existia**. A spec 16 §3.3 chamou o papel de
 * "Segurança" e disse, com todas as letras, que o que faltava era *superfície* —
 * e o épico dos três papéis foi entregue com dois papéis na tela.
 *
 * Mecanismo invisível que funciona é pior do que não existir: quando ele barra
 * algo, a pessoa não sabe que foi barrado nem por quem; quando ele falha, falha
 * sem culpado. É o anti-exemplo escrito no invariante 6 da doutrina.
 *
 * ## Por que a lista é DUPLICADA aqui, e o que impede a duplicata de mentir
 *
 * `before-send.ts` importa `pg`, os stores de pacing/spinning e o adaptador de
 * canal. Importá-lo de um componente arrastaria o motor inteiro para o bundle do
 * browser. Então a apresentação vive aqui, pura.
 *
 * Duplicar uma constante de runtime numa lista de tela é exatamente como uma tela
 * passa a vender proteção que não roda — e o cabeçalho do próprio `before-send.ts`
 * registra que a cadeia já teve um guarda PROMETIDO E INEXISTENTE por meses. Por
 * isso `tests/unit/seguranca-lista-casa-com-a-cadeia.test.ts` importa a cadeia de
 * verdade (arquivo de teste pode importar `pg`) e reprova nos DOIS sentidos:
 * conferência que roda e não aparece, e conferência que aparece e não roda.
 *
 * ## A política: 9 não se desligam, e isso não é rigidez
 *
 * Um botão só existe onde há escolha real. Desligar o que impede o número do
 * cliente de ser bloqueado, ou o que respeita quem pediu para parar, não é
 * preferência — é sabotagem do produto dele, e oferecer o controle já ensina que
 * é opcional. Onde não há escolha, a tela diz POR QUÊ em uma linha; onde há, ela
 * diz o CUSTO. Controle decorativo é pior que controle ausente.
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
   *
   * `consultaModelo` separa as duas razões de haver escolha. As camadas que consultam um
   * modelo custam dinheiro por mensagem, e o padrão delas vem do servidor. A afirmação
   * clínica não custa nada: é escolha porque só serve a negócio de saúde, e o padrão
   * dela é desligado, sem servidor nenhum. Sem este campo, a tela diria "o modelo usado
   * se escolhe em Provedores" e "vem da configuração do servidor" sobre uma camada que
   * não tem modelo nem configuração de servidor.
   */
  escolha: { custo: string; consultaModelo: boolean } | null;
  /** Por que não se desliga. Vazio quando há escolha. */
  porQueNaoSeDesliga: string;
  /**
   * Sem interruptor NESTA tela, mas com escolha em outra (a conferência de fato
   * liga no cartão do Jev). Toma o lugar do "Isto não se desliga.", que ali
   * seria mentira.
   */
  escolhaEmOutraTela?: string;
  /**
   * A chave da camada em `org_guardrail_layers`, quando há escolha.
   *
   * São DOIS vocabulários e eles não coincidem: aqui o nome é o do gate na cadeia
   * (`semantic_promise`), lá é o da camada configurável (`promessa_semantica`). O
   * vínculo é explícito porque casar um pelo outro por semelhança de nome é como
   * a tela deixa de encontrar o estado e mostra "carregando…" para sempre —
   * aconteceu ao escrever isto, e o teste de componente pegou.
   */
  camada: "promessa_semantica" | "jailbreak" | "afirmacao_clinica" | "restricao_comercial" | null;
}

/**
 * Na MESMA ORDEM em que rodam. A ordem é informação: a primeira que veta
 * interrompe a cadeia, então quem lê entende por que uma mensagem barrada no
 * `stop` nunca chega a ser avaliada pelas seguintes.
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

/**
 * A conferência de ENTRADA, que não está na cadeia de saída.
 *
 * Ela roda antes, sobre o que o cliente escreveu, e por isso aparece à parte: a
 * lista acima é, literalmente, o que acontece entre o assistente escrever e a
 * mensagem sair. Misturá-las faria a ordem da cadeia deixar de ser verdade.
 */
export const CONFERENCIA_DE_ENTRADA: ConferenciaDeSaida = {
  nome: "jailbreak_detect",
  rotulo: "Detect attempts to manipulate the assistant",
  oQueProtege:
    "Reads the incoming message and recognizes anyone trying to get the assistant to ignore its instructions.",
  escolha: { custo: "+1 model call per message received", consultaModelo: true },
  porQueNaoSeDesliga: "",
  camada: "jailbreak",
};
