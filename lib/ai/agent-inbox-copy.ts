/**
 * Tradução leiga (pt-br) dos itens da inbox do runtime do agente (Operação
 * Visível F1). `kind` é contrato do engine (agent_inbox_items.kind, migration
 * 0050) — a central de avisos mostra o que aconteceu sem jargão.
 */

import type { InboxKind } from "@/lib/agent-engine/db/repository";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

export type AgentInboxSeverity = "info" | "warn" | "critical";

/**
 * `satisfies Record<InboxKind, string>` é o que faz o compilador cobrar: kind
 * novo no tipo sem rótulo aqui = erro de build. Antes isto era
 * `Record<string, string>`, que aceita qualquer chave e **não exige nenhuma** —
 * uma anotação que parecia tipagem e era o oposto dela. Foi assim que
 * `next_action_ambiguous` chegou à tela caindo no genérico "Aviso do
 * assistente": o item existia para pedir uma escolha e se anunciava sem dizer
 * de quê.
 */
export const KIND_LABEL = {
  // Diz que ALGUÉM ESPERA, não que um registro envelheceu. "Caso parado há
  // 24h" descreve a tabela; do lado de lá existe uma pessoa que pediu algo e
  // não teve resposta, e é isso que faz quem lê a Central abrir o item.
  case_stale: "A conversation is waiting for the team's decision",
  appointment_outcome_required:"Confirm attendance at the appointment",
  appointment_recovery_review:"The recovery needs a decision from the team",
  routing_unassigned: "Conversation waiting for an owner",
  // Diz o que ACONTECEU com o atendimento, não o nome do ajuste: a IA ficou com
  // a conversa o prazo inteiro e não chamou ninguém.
  routing_ia_wait_expired: "The AI didn't hand off the conversation in time",
  qr_rescan: "WhatsApp connection dropped — you need to scan the QR code again",
  job_dead: "An assistant task failed and stopped retrying",
  event_dead: "An incoming event couldn't be processed",
  budget_exceeded: "The AI budget was reached",
  handoff: "The assistant handed a conversation off to a human",
  promotion_review: "Assistant improvement proposal awaiting your review",
  judge_unaligned: "The quality evaluator needs recalibration",
  followup_dead: "A follow-up flow stopped retrying",
  snooze_expired: "The lead didn't respond within the deadline you set",
  next_action_ambiguous: "Next action with no deal defined — needs your choice",
  risk_backlog_seeded: "Deals that were already stalled — need a decision",
  reactivation_expired: "The suggestion to reconnect has expired — decide",
  // Diz o que ACONTECEU com o cliente, não o que falhou por dentro: o dono do
  // negócio precisa saber que um atendimento saiu capado, não que um token
  // colidiu. O motivo técnico fica no corpo do aviso, para quem for investigar.
  capabilities_missing: "A conversation ended without the tools you turned on",
  // Diz o que o CLIENTE viu, não o que o worker registrou: uma resposta que
  // ficou "enviando" para sempre é, do lado de lá, uma mensagem que nunca
  // chegou. O motivo técnico fica no corpo do aviso.
  message_send_stuck: "A reply got stuck and didn't reach the client",
  midia_nao_lida: "The agent couldn't read a photo or audio the client sent",
  // Diz o que o CLIENTE vive, não a configuração: do lado de lá as mensagens
  // chegam e ninguém responde. "Modo de teste sem número autorizado" descreve
  // o campo; "a IA não responde ninguém" é o que faz o operador agir.
  canal_mudo_sem_numero: "A channel is in test mode — the AI doesn't respond to anyone on it",
  // Diz o que ACONTECEU e a consequência para quem está do outro lado. "Pausado"
  // sozinho descreve o toggle que alguém clicou; "não recebe nem envia
  // mensagens" é o que muda para quem estava esperando mensagem neste canal —
  // e é a frase que faz quem lê no outro turno abrir o item.
  canal_pausado: "A channel was paused — it neither receives nor sends messages",
  // Diz o que o CLIENTE está esperando, não o que o sistema deixou de gravar.
  // "Promessa não cumprida" é a única frase que faz o dono do negócio agir: do
  // lado de lá existe uma pessoa que ouviu um compromisso e está aguardando.
  // O que a PLATAFORMA decidiu, não o assistente. O texto diz o que mudou e
  // por que importa agora — quem lê a Central quer saber se pode trabalhar, não
  // qual evento chegou.
  channel_template_review: "A message template changed status in the review",
  // Diz o CANAL porque a frase acima não diz, e as duas podem coexistir na
  // mesma empresa: quem lê precisa saber em qual tela procurar o modelo.
  channel_template_review_direct: "An official WhatsApp template changed status during review",
  channel_number_alert: "Your WhatsApp number needs attention",
  // "ninguém cumpriu" é um veredito que NENHUMA linha de código apura — o
  // sistema não sabe se a promessa foi cumprida, e agendar um retorno não é
  // cumprir. "ninguém ficou responsável" é exatamente o que `apuraDonoDaPromessa`
  // mede: houve ferramenta neste turno? há retorno vivo? Se não, ninguém assumiu.
  promise_unfulfilled: "The assistant promised something to a client and no one was left in charge",
  contact_proposal_expired:
    "Information the assistant heard from a client expired without anyone checking it",
  // Diz o que ACONTECEU, e nunca que algo parou — contraste deliberado com
  // `budget_exceeded` ("foi atingido"). Quem lê este aviso ainda tem a IA
  // respondendo; confundir os dois faria o dono do negócio correr atrás de uma
  // parada que não houve, ou ignorar a que houve.
  budget_warning: "AI spending went over the alert threshold you set",
  // Diz o que ACONTECEU com o material, e nunca "a indexação falhou": quem
  // subiu um PDF quer saber que o agente ainda não sabe o que está nele.
  conhecimento_nao_indexado: "A material you uploaded didn't make it into the knowledge base",
  // Diz o que ficou por fazer, não o que o sistema registrou: "chamada perdida"
  // é o fato, e o que a pessoa precisa saber é que alguém tentou falar e não
  // conseguiu. O motivo cru do upstream (`user_ended`, `do_not_disturb`) nunca
  // chega à tela — vira frase de gente no corpo do aviso, escrito pelo worker.
  voice_call_missed: "Someone called and no one answered",
  proposal_expired_notice: "A proposal expired without a decision",
  proposal_acceptance_rate_drop: "The proposal acceptance rate dropped",
  proposal_promised_not_created: "A promised proposal wasn't created",
  // Diz o que NÃO aconteceu do ponto de vista de quem opera — "não chegou ao
  // WhatsApp da equipe" —, e nunca "a entrega falhou": quem lê precisa entender
  // que o caso continua aberto e que ninguém foi avisado por fora do CRM. O
  // código do erro (`canal_desconectado`, `teto_diario_do_numero`) vira frase no
  // CORPO do aviso, escrito pelo handler; aqui é só o título.
  aviso_de_caso_nao_entregue: "A conversation alert didn't reach the team's WhatsApp",
  // Diz o que o fluxo NÃO está fazendo, não o que falta no cadastro. "Sem
  // agente vinculado" descreve a linha do banco; do lado de lá existe gente que
  // devia estar recebendo mensagem e não recebe, e é isso que faz alguém abrir
  // o aviso. O passo que conserta fica no corpo.
  followup_sem_agente: "A follow-up is published and isn't triggering",
  // Diz QUEM percebeu: o pedido não foi visto pela regra de hoje, e o aviso é
  // uma leitura do Jev — quem abre precisa saber que a conversa não foi passada
  // nem o contato bloqueado. O que fazer vai no corpo.
  jev_pedido_de_humano: "Request to talk to a person, detected by Jev",
  jev_parar_de_receber: "Request to stop receiving messages, detected by Jev",
  proposta_travada: "A proposal got stuck sending and went back to draft",
  proposta_pronta_para_revisao: "A proposal is ready for review",
  // Rótulo do KIND, embaixo de todo item org_reativada. Desde a 0583 o `title`
  // que fn_reativar_organizacao grava varia ("há conversas para revisar" ou
  // "há agendamentos e follow-ups para revisar"), e o rótulo não promete nenhum
  // dos dois: o que parou está no corpo; o que fazer, na orientação.
  org_reativada: "The account was reactivated — there's something to review",
  // Régua de cobrança ou teto de IA do plano: quem resolve é o admin, em Plano e cobrança.
  cobranca: "The company's plan and billing need attention",
  email_de_login_trocado: "A team member's login email was changed",
  // Diz QUANDO o prazo está, não que "a tarefa vence": os dois avisos da mesma
  // família (#2529) têm de se ler diferentes num relance, e o que muda é se
  // ainda dá tempo de concluir ou se já é o vencimento que aconteceu.
  task_due: "A task is close to its due date",
  task_overdue: "A task passed its due date without being completed",
  // Diz o que a CONEXÃO fez e o que ficou para trás, não o mecanismo da
  // recuperação. O resultado (quantas mensagens, por que parou) fica no corpo.
  recuperacao_da_queda: "The connection came back from an outage — conversation recovery",
  // Diz o que o CLIENTE viveu: escreveu, o número estava fora, e ninguém respondeu.
  cliente_sem_resposta_na_queda: "A customer wrote while the number was down and hasn't had a reply yet",
  // Diz o que o CLIENTE vive: a conta que respondia por assinatura do ChatGPT
  // foi recusada e a IA parou. "Token expirado" é vocabulário de quem instalou;
  // "parou de responder" é o que faz quem lê a Central agir — e a ação é uma
  // só, reconectar em Credenciais.
  assinatura_desconectada: "The ChatGPT account disconnected — the AI stopped replying",
  other: "Assistant alert",
} as const satisfies Record<InboxKind, string>;

export const SEVERITY_LABEL: Record<AgentInboxSeverity, string> = {
  info: "informational",
  warn: "attention",
  critical: "critical",
};

/**
 * O parâmetro segue `string` (não `InboxKind`) de propósito: o kind chega do
 * banco em runtime, e um clone com engine mais novo pode trazer um valor que
 * este build não conhece. O genérico é a defesa para ESSE caso — não para
 * cobrir esquecimento, que agora o compilador pega acima.
 */
export function kindLabel(kind: string, t: (texto: string) => string = (texto) => texto): string {
  return t((KIND_LABEL as Record<string, string>)[kind] ?? "Assistant alert");
}

/** Por que ninguém ficou responsável — o que muda é a AÇÃO que cabe a quem lê. */
export type PromessaSemDono =
  | "operador_sem_ferramentas"
  | "operador_nao_agiu"
  | "operador_nao_rodou";

/**
 * O texto do aviso de promessa sem responsável.
 *
 * ═══ A REGRA DE ESCRITA, E POR QUE ELA É ESTREITA ═══
 *
 * Nenhuma frase daqui afirma que a promessa foi ou não foi CUMPRIDA. O sistema
 * não sabe: agendar um retorno não é cumprir, e mandar uma mensagem depois
 * também não. O que ele apura é se **alguém ficou responsável**, e é só isso que
 * o texto pode dizer. A versão anterior afirmava "o sistema ainda não registrou
 * o cumprimento" — um veredito que nenhuma linha de código tinha apurado, no
 * único item que esta feature mostra ao dono do negócio.
 *
 * As três variantes dizem o MESMO fato e mudam só a ação: sem capacidade
 * marcada, o caminho é a tela do assistente; com capacidade e sem ação, é
 * decidir sobre este cliente. Um texto único mandaria metade das pessoas para o
 * lugar errado.
 */
export function copyDaPromessaSemDono(
  quantas: number,
  porque: PromessaSemDono,
  /**
   * O idioma da ORGANIZAÇÃO. O aviso é LINHA gravada — a Central mostra como
   * veio, sem passar por `t()` —, então é na escrita que ele ganha o idioma de
   * quem vai ler, como o aviso de passagem para pessoa já fazia.
   */
  idioma: Idioma = "en",
): { title: string; body: string } {
  const title =
    quantas === 1
      ? traduzir("The assistant promised something to the client and no one was left in charge", idioma)
      : `${quantas} ${traduzir("promises to the client with no one in charge", idioma)}`;

  const CORPO: Record<PromessaSemDono, string> = {
    operador_sem_ferramentas:
      "In this conversation the assistant agreed on something with the client. It doesn't have any capability marked yet to record this in the system, so nothing was scheduled or noted. Open the conversation to see what was agreed — and, on the assistant's screen, mark what it can do.",
    operador_nao_agiu:
      "In this conversation the assistant agreed on something with the client and didn't record any next step for it — there's no follow-up scheduled. Open the conversation, check what was agreed, and decide who'll do it.",
    operador_nao_rodou:
      "In this conversation the assistant agreed on something with the client, and the part that organizes the system didn't run in this conversation. Nothing was scheduled. Open the conversation to see what was agreed and decide who'll do it.",
  };

  return { title, body: traduzir(CORPO[porque], idioma) };
}

/**
 * Os textos da recuperação das conversas da queda (Spec 32, seção 4).
 *
 * Um motivo por texto, e o motivo é o que o administrador precisa saber para
 * agir: a conta recuperou, parou no meio, ou nem começou e por quê. O título vai
 * para a linha do aviso; o corpo, com os números e as datas já formatados pelo
 * chamador (é lá que mora o fuso), vai para a coluna `body`.
 *
 * Como os avisos de `canal_pausado`, o texto é gravado em português e lido como
 * veio: não passa por `t()` na escrita. A tradução de rótulo mora em `KIND_LABEL`.
 */
export type MotivoDoResumoDaRecuperacao =
  | "concluida"
  | "erro"
  | "numero_mudou"
  | "numero_nao_confirmado"
  | "acervo_desligado";

export interface DadosDoResumoDaRecuperacao {
  mensagens?: number;
  conversas?: number;
  /** Início da janela, já formatado (ex.: "20/10/2026 08:00"). */
  desde?: string;
  /** Fim da janela, já formatado. */
  ate?: string;
  /** O erro já resumido para uma frase (`resumirErroDaImportacao`). */
  erro?: string;
}

const TITULO_DO_RESUMO: Record<MotivoDoResumoDaRecuperacao, string> = {
  concluida: "Conversations from the outage recovered",
  erro: "The recovery of conversations from the outage stopped",
  // Os três motivos que não recuperaram nada dizem o mesmo fato ao administrador.
  // O que muda é o porquê, e esse vai no corpo.
  numero_mudou: "The conversations from the outage weren't recovered",
  numero_nao_confirmado: "The conversations from the outage weren't recovered",
  acervo_desligado: "The conversations from the outage weren't recovered",
};

/**
 * O título e o corpo do resumo da recuperação, por motivo.
 *
 * Os motivos "número mudou" e "número não confirmado" existem para o mesmo
 * cuidado: a recuperação traria mensagens de OUTRO aparelho, ou de um número que
 * ninguém conferiu. Por isso o texto diz o motivo e não promete nada do conteúdo.
 */
export function copyDoResumoDaRecuperacao(
  motivo: MotivoDoResumoDaRecuperacao,
  dados: DadosDoResumoDaRecuperacao,
): { title: string; body: string } {
  const CORPO: Record<MotivoDoResumoDaRecuperacao, string> = {
    concluida:
      `We recovered ${dados.mensagens ?? 0} messages from ${dados.conversas ?? 0} conversations from the period the number was down (${dados.desde ?? ""} to ${dados.ate ?? ""}).`,
    erro:
      `The recovery of conversations from the outage stopped: ${dados.erro ?? "reason not recorded"}. See Connections.`,
    numero_mudou:
      "The connection's number changed on reconnection. The conversations from the downtime weren't recovered, so as not to bring in messages from another device.",
    numero_nao_confirmado:
      "We couldn't confirm the connection's number after it came back. The conversations from the downtime weren't recovered.",
    acervo_desligado:
      "The connection came back, but \"Keep history\" is turned off on it: there's no way to recover the conversations from the downtime.",
  };
  return { title: TITULO_DO_RESUMO[motivo], body: CORPO[motivo] };
}

/** O título do aviso por cliente sem resposta: a conversa é a referência, e o nome do cliente não entra (sem PII). */
export const TITULO_DO_CLIENTE_SEM_RESPOSTA_NA_QUEDA =
  "Customer wrote during the outage and hasn't had a reply yet";

/** O corpo do mesmo aviso. Não traz nome, número nem trecho de mensagem. */
export const CORPO_DO_CLIENTE_SEM_RESPOSTA_NA_QUEDA =
  "This customer wrote while the number was down and hasn't had a reply yet.";
