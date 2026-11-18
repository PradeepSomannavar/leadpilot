/**
 * O TEXTO DO AVISO `event_dead` — um texto, os DOIS drenos que desistem.
 *
 * Existem dois lugares que marcam um evento de `event_log` como `dead`:
 * `lib/event-log/drain.ts` (mídia, automações, integrações — todo tipo com
 * handler registrado) e `lib/agent-engine/edge/crm/drain.ts`, que drena só
 * `ai_agent.dispatch_requested`, o evento que faz a IA responder o cliente. O
 * aviso nasceu no primeiro e o segundo seguia morrendo calado. O texto mora aqui
 * para os dois dizerem a mesma coisa, e para a regra de escrita valer nos dois.
 *
 * ═══ A REGRA DE ESCRITA ═══
 *
 * O corpo só pede o que a tela oferece. A primeira versão mandava "conferir o
 * registro de eventos e reprocessar" — não existe tela de `event_log` nem botão
 * de reprocessar, e um evento `dead` não volta para a fila sozinho. O aviso
 * pedia a quem lê a Central uma ação que o produto não oferece.
 *
 * O que a tela DE FATO oferece, e por isso o que o corpo diz:
 *  - a orientação da política (`POLITICAS_DE_AVISO.event_dead`), renderizada
 *    pela Central logo abaixo — não se repete aqui;
 *  - o botão "Marcar resolvido", que é o que REARMA o aviso: enquanto este
 *    estiver aberto, as mortes seguintes DA MESMA FAMÍLIA na organização não
 *    abrem outro. Quem não souber disso resolve o primeiro problema e fica
 *    cego para o segundo;
 *  - quando o dreno sabe o que o evento ia fazer, o lugar onde a pessoa
 *    consegue fazer à mão o que o sistema não fez.
 *
 * ═══ QUEM LÊ NÃO PROGRAMA — O TÉCNICO VAI NO FIM, ROTULADO ═══
 *
 * A Central é lida pelo dono do negócio. A versão anterior abria o corpo com
 * `O evento "media.persist_requested" falhou 5 vezes… Motivo: <cru>` — e, no
 * aviso da IA, o motivo cru era uma frase do Postgres em inglês (`insert or
 * update on table "job_queue" violates foreign key constraint…`). Medido na QA
 * do lote 9 da triagem, pela tela.
 *
 * Então o corpo começa pelo que aconteceu e pelo que a pessoa pode fazer, e o
 * nome do evento e o motivo ficam no fim, depois de `DETALHE_TECNICO`, para
 * quem der suporte. O motivo NÃO é traduzido nem escondido: é a única pista de
 * quem investiga, e uma tradução nossa de mensagem de banco erraria em silêncio.
 *
 * O título também é para quem lê a Central: o nome do evento não entra nele
 * (ele está no detalhe técnico do corpo). O dedupe do dreno de handlers é por
 * `kind`, então tirar o nome do título não junta nem separa avisos.
 *
 * ═══ AS DUAS FAMÍLIAS, E POR QUE A CHAVE É O TÍTULO ═══
 *
 * Os dois drenos abrem o mesmo `kind` (`event_dead`). Com o dedupe só por
 * `kind`, um aviso de mídia aberto engolia a morte do despacho da IA — medido:
 * com um `event_dead` de mídia aberto, três despachos mortos não abriam nada, e
 * o aviso que dizia "a IA deixou de responder" nunca chegava à Central. É o
 * pior dos silêncios, porque o efeito perdido é a resposta ao cliente.
 *
 * Então há duas famílias, cada uma com no máximo um aviso aberto por
 * organização: a IA que deixou de responder (título fixo,
 * `IA_QUE_NAO_RESPONDEU.titulo`) e todos os outros processamentos. Um `kind`
 * próprio seria a chave mais limpa, mas `agent_inbox_items.kind` tem CHECK — o
 * kind novo pediria migration, apêndice, rótulo pt/es e política de destino
 * para separar dois textos do mesmo aviso. O título fixo já é o que a Central
 * mostra e o que distingue as famílias; se ele mudar de redação, o aviso aberto
 * com o texto antigo deixa de deduplicar UMA vez, e o efeito é um aviso a mais,
 * nunca um a menos.
 */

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
 * O `titulo` é a chave do dedupe dos DOIS drenos: o do agent-engine deduplica
 * por ele, e o de handlers o exclui do seu.
 */
export const IA_QUE_NAO_RESPONDEU = {
  titulo: "The AI stopped replying to a customer message",
  consequencia:
    "A customer wrote and the AI didn't reply; if they don't write again, the conversation goes unanswered. Open the Inbox and reply to the conversations that are waiting.",
  rearme:
    "While this warning is open, other AI replies that stop trying don't open a new warning: once the cause is fixed, mark it as resolved to be notified again.",
} as const;

/**
 * A mensagem do cliente que o banco não conseguiu gravar — a terceira família.
 * O cron `webhook-replay` reprocessa o arquivo do webhook enquanto o banco falha
 * de forma transitória; quando desiste, a mensagem não existe no CRM e ninguém
 * a verá pela tela. É o mesmo tamanho de dano da IA que não respondeu (o cliente
 * falou e ninguém ouviu), e por isso tem título próprio: o dreno de handlers o
 * exclui do seu dedupe, como exclui o da IA.
 */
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
 *
 * O canal intermediado responde ao provedor antes de processar
 * (`lib/channels/entrada-aceita.ts`), então quem desiste dela é o cron
 * `webhook-replay`, depois do teto de tentativas. O texto da terceira não serve:
 * ela culpa o banco (aqui a causa pode ser outra) e manda olhar "o celular do
 * número", que o número oficial não tem — as conversas ficam no painel do
 * provedor.
 *
 * Título próprio pela mesma razão da terceira: o dreno de handlers o exclui do
 * seu dedupe — senão um aviso destes aberto calaria as outras tarefas que param
 * de tentar.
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
 * da janela de retomada: a quinta família. O reprocessamento roda os efeitos sem a
 * IA, então o texto da quarta seria falso: a mensagem ESTÁ no Inbox. Título próprio
 * pela mesma razão das outras: o dreno de handlers o exclui do seu dedupe.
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
