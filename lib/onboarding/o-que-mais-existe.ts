/**
 * O que mais existe no sistema, além do que a pessoa acabou de montar.
 *
 * O wizard terminava com um botão que entregava o dono numa caixa de conversas
 * vazia. Ele tinha acabado de montar um funcionário e não fazia ideia de que
 * existe um lugar onde a IA pede ajuda, outro que mostra quem esfriou, outro
 * onde ela propõe as próprias melhorias. Descobrir isso ficava por conta da
 * curiosidade — e a maioria não volta para explorar menu.
 *
 * As frases NÃO são escritas aqui: vêm do registro de navegação, que já as tem
 * em português de dono de negócio e é a mesma fonte que alimenta o menu, o hub
 * e a busca. Uma segunda redação divergiria na primeira vez que alguém mudasse
 * uma das duas.
 *
 * A seleção é curada de propósito. São 34 destinos no produto; despejar todos
 * no fim do wizard seria trocar "não sei o que existe" por "não sei por onde
 * começar".
 */
import { NAV_DESTINATIONS } from "@/lib/navigation/registry";

/**
 * Na ordem em que fazem sentido para quem acabou de montar o funcionário.
 *
 * `comoChamar` existe porque os rótulos do menu ainda são "Inbox", "Kanban",
 * "Follow-ups", "Alertas" — nomes que quem instalou o sistema há dez minutos não
 * reconhece. Aqui a peça é apresentada pelo que ela FAZ. O menu continua com os
 * nomes dele (mudá-los é outra frente, com contrato de teste próprio); o que
 * este arquivo não faz é reescrever a DESCRIÇÃO, que segue vindo do registro.
 */
const CURADORIA: {
  href: string;
  comoChamar: string;
  porQue: string;
  comoFunciona: string[];
}[] = [
  {
    href: "/app/inbox",
    comoChamar: "The conversations",
    porQue: "This is where conversations arrive, with you and it responding side by side.",
    comoFunciona: [
      "The client sends a message on WhatsApp",
      "It responds on its own, following the house rules you wrote",
      "If you join the conversation, it steps aside and lets you take over",
    ],
  },
  {
    href: "/app/kanban",
    comoChamar: "The client board",
    porQue: "Each client becomes a card, and it moves the card on its own as the conversation progresses.",
    comoFunciona: [
      "Each client becomes a card, in the first column",
      "As the conversation progresses, it moves the card between columns on its own",
      "You can drag the card by hand whenever you want — the board is yours",
    ],
  },
  {
    href: "/app/ai/followups",
    comoChamar: "Reconnect with people who disappeared",
    porQue: "So no client disappears into silence — it reaches back out on its own, at the right time.",
    // A peça mais técnica do produto, e a que mais assusta quem lê o nome. Os
    // passos abaixo são o comportamento real: `reactivity.ts` reage a mensagem
    // recebida, a pedido de parar e a atendimento humano; `intervencao.ts` é
    // quem dá as quatro formas de mexer no meio do caminho.
    comoFunciona: [
      "The client stops responding in the middle of the conversation",
      "After the time you set, it sends a message bringing up the topic again",
      "If the client responds, the follow-up stops right away — no one is chased",
      "If the client asks to stop, it stops and doesn't write again",
      "And you can pause, postpone, skip a step, or cancel whenever you want",
    ],
  },
  {
    href: "/app/radar",
    comoChamar: "What's going cold",
    porQue: "Who's gone cold and is still open, so you can act before losing them.",
    comoFunciona: [
      "It tracks how long each open deal has gone without a response",
      "The ones going cold rise to the top of this list",
      "You decide who deserves a nudge from you, instead of finding out too late",
    ],
  },
  {
    href: "/app/ai/inbox",
    comoChamar: "When it asks for help",
    porQue: "When it gets stuck on something only a person can solve, the request shows up here.",
    comoFunciona: [
      "It runs into something it can't decide on its own — a discount, an exception, a strange case",
      "Instead of making something up, it stops and opens a request here",
      "You decide, and it moves forward again with your answer",
    ],
  },
  {
    // A PORTA DE DESCOBERTA do aviso no WhatsApp (B1 da revisão de UX).
    //
    // A entrada no menu existe, e ela não basta: numa instalação nova a tela de
    // Casos está VAZIA, então um botão lá em cima é invisível justamente no dia
    // em que o recurso precisava já estar ligado — e quase ninguém volta a
    // explorar menu. Aqui a pessoa está sendo conduzida, acabou de montar o
    // funcionário e acabou de ler que ele às vezes trava. É o instante em que
    // "quer ser avisado no seu WhatsApp quando isso acontecer?" faz sentido.
    //
    // Fica DEPOIS de "Quando ele pede ajuda" de propósito: a pergunta só é
    // compreensível depois de a pessoa saber que existe um pedido de ajuda.
    href: "/app/ai/cases/avisos",
    comoChamar: "Get notified on your WhatsApp",
    porQue: "You don't keep the system open all day — but you do keep WhatsApp open.",
    // Comportamento real do motor (`lib/escalacao/aviso-ao-suporte.ts`): o aviso
    // sai na ABERTURA do caso, uma vez, e o número escolhido só recebe — o que
    // chegar nele é descartado antes de virar contato. A exceção é a opção
    // "Responder casos por este WhatsApp" (desligada por padrão), que aceita
    // RESPONDER/PERGUNTAR (`lib/escalacao/resposta-whatsapp-ao-caso.ts`).
    comoFunciona: [
      "You choose a team number to receive alerts",
      "When it gets stuck and opens a help request, a message arrives at that number, right away",
      "The message brings the subject and a link that opens the conversation — and never the client's phone number",
      "Replying to that number doesn't reach the client: it's for the team only",
      "If you turn the option on, the team can also guide the AI by replying to the alert with RESPONDER or PERGUNTAR",
    ],
  },
  {
    href: "/app/ai/proposals",
    comoChamar: "Its ideas",
    porQue: "Over time it suggests its own improvements — and you decide whether they go live.",
    // `apply-proposal.ts`: nada auto-aplica. O clique de aplicar é o gate humano,
    // e o que ele faz é criar uma versão NOVA do agente — a publicada não muda
    // até o ponteiro virar.
    comoFunciona: [
      "It tracks its own conversations and notices what could go better",
      "Writes the suggestion here, in Portuguese, and waits",
      "Nothing changes on its own: it only takes effect when YOU approve it",
    ],
  },
];

export interface PecaDoSistema {
  href: string;
  /** Como a peça é apresentada a quem acabou de montar o funcionário. */
  comoChamar: string;
  /** O nome que ela tem no menu — para a pessoa reencontrá-la depois. */
  label: string;
  /** A frase do registro — a mesma do menu e da busca. */
  descricao: string;
  /** Por que ela importa para quem acabou de montar o funcionário. */
  porQue: string;
  /**
   * Como a peça funciona, em passos — o "tutorial" que o wizard deve a quem
   * acabou de instalar o sistema.
   *
   * Uma frase basta para dizer que a peça EXISTE; não basta para o follow-up,
   * que é a peça mais técnica do produto e a que mais assusta pelo nome. Quem lê
   * "volta a falar com quem sumiu" sem saber que o retorno PARA quando o cliente
   * responde imagina um robô perseguindo cliente — e desliga a peça que mais
   * recupera venda.
   *
   * ⚠️ CADA PASSO É COMPORTAMENTO REAL, verificado no código que o executa. Um
   * tutorial que promete o que o produto não faz é pior que tutorial nenhum: a
   * pessoa confia, não confere, e descobre com o cliente na linha.
   */
  comoFunciona: string[];
}

export function oQueMaisExiste(): PecaDoSistema[] {
  const porHref = new Map(NAV_DESTINATIONS.map((d) => [d.href as string, d]));
  return CURADORIA.flatMap((c) => {
    const d = porHref.get(c.href);
    // Destino que saiu do registro não vira card órfão apontando para o vazio.
    if (!d) return [];
    return [
      {
        href: c.href,
        comoChamar: c.comoChamar,
        label: d.label,
        descricao: d.description,
        porQue: c.porQue,
        comoFunciona: c.comoFunciona,
      },
    ];
  });
}
