/**
 * Tradução leiga (pt-br) dos casos humanos (spec 15) — a superfície onde o
 * atendente vê os bloqueios que a IA não resolve sozinha e devolve a
 * resposta. Um caso NÃO é handoff: a IA segue conversando com o cliente,
 * só que espera o humano resolver um bloqueio pontual. Nunca mostrar enum
 * cru (status/kind/actor_kind/source) ao atendente — sempre via este mapa.
 */
import type { CaseEvent, CaseHumanAction, CaseStatus } from "@/hooks/ai/useCases";

/**
 * DO QUE O CASO TRATA — o vocabulário que a IA escolhe e por onde a fila se tria.
 *
 * ⚠️ ESTA CONSTANTE É A FONTE. A coluna `agent_cases.kind` é `text` **sem
 * CHECK**, pela doutrina de vocabulário aberto do CLAUDE.md: o que serve muda
 * com o nicho, e um CHECK fixo exigiria migration por negócio e quebraria o
 * `update.sh` de um clone com valor próprio. Quem prende o vocabulário é isto
 * aqui — e quem escreve usa a constante, nunca uma string literal.
 *
 * ⚠️ A LISTA É CURTA DE PROPÓSITO. Ela existe para TRIAR, não para descrever: o
 * que o caso é em detalhe já está no `title` e no `summary`, escritos pela IA
 * com as palavras daquele cliente. Vinte categorias dariam a ilusão de precisão
 * e produziriam classificação inconsistente — o modelo escolheria diferente para
 * o mesmo pedido em dias diferentes, e o filtro pioraria em vez de ajudar.
 *
 * Medido no CRM de origem (102 pedidos): agendamento 53, atendimento humano 33,
 * remarcação 4, pagamento 4, curso 3, cancelamento 2, dúvida 2, outro 1. As três
 * primeiras são a mesma pergunta ("mexer no horário de alguém") e colapsam em
 * `agendamento`; "atendimento humano" não entra porque no destino pedir uma
 * pessoa é handoff, não caso.
 */
export const TIPOS_DE_CASO = {
  agendamento: "Hours",
  duvida: "Question",
  problema: "Something went wrong",
  financeiro: "Payment",
  acesso: "Access or sign-up",
  outro: "Other",
} as const;

export type TipoDeCaso = keyof typeof TIPOS_DE_CASO;

/** O que a IA lê para escolher. Uma frase por tipo, sem exemplo de nicho. */
export const TIPOS_DE_CASO_PARA_A_IA: Record<TipoDeCaso, string> = {
  agendamento: "marcar, remarcar ou cancelar um horário",
  duvida: "uma pergunta que você não conseguiu responder",
  problema: "algo deu errado, uma reclamação, um atendimento insatisfatório",
  financeiro: "pagamento, cobrança, valor, reembolso",
  acesso: "liberar acesso, corrigir cadastro, senha",
  outro: "não se encaixa em nenhum dos acima",
};

/**
 * O rótulo de um tipo vindo do banco.
 *
 * Aceita `string` e não `TipoDeCaso` de propósito: o valor chega em runtime, e
 * um clone com engine mais novo (ou um caso classificado antes de alguém
 * encurtar a lista) pode trazer algo que este build não conhece. Cair no
 * genérico é o desfecho certo — vocabulário aberto sem fallback é vocabulário
 * que quebra a tela.
 */
export function tipoDeCasoLabel(kind: string): string {
  return (TIPOS_DE_CASO as Record<string, string>)[kind] ?? TIPOS_DE_CASO.outro;
}

export const STATUS_LABEL: Record<CaseStatus, string> = {
  awaiting_human: "Waiting for you",
  awaiting_lead: "Waiting for the client",
  resolved: "Completed",
  escalated: "Switched to human support",
  cancelled: "Canceled",
};

export const STATUS_BADGE_VARIANT: Record<CaseStatus, "warning" | "info" | "success" | "neutral"> = {
  awaiting_human: "warning",
  awaiting_lead: "info",
  resolved: "success",
  escalated: "neutral",
  cancelled: "neutral",
};

/**
 * Por que o painel de resposta está desabilitado fora de `awaiting_human`.
 * Sem entrada para `awaiting_human` de propósito — ali o painel está ativo.
 */
export const CASE_REPLY_DISABLED_REASON: Partial<Record<CaseStatus, string>> = {
  awaiting_lead: "Waiting for the customer to respond — the AI will notify you once it has the information.",
  resolved: "This case has already been completed.",
  escalated: "This case switched to human support — it no longer needs a response here.",
  cancelled: "This case was canceled.",
};

export interface CaseActionOption {
  action: CaseHumanAction;
  label: string;
  help: string;
}

/** As 3 ações do POST .../reply — rótulo + efeito em 1 linha (não é óbvio). */
export const CASE_ACTIONS: CaseActionOption[] = [
  {
    action: "resolved",
    label: "Complete",
    help: "The AI notifies the customer and closes the matter.",
  },
  {
    action: "need_lead_info",
    label: "I need info from the customer",
    help: "The AI asks the customer, and the case comes back to you once they respond.",
  },
  {
    action: "escalate",
    label: "I can't — hand off to a human",
    help: "Leaves the AI: the conversation becomes a real human conversation.",
  },
];

/**
 * A 4ª porta — a que NÃO manda mensagem ao cliente (#3810).
 *
 * Fica fora de `CASE_ACTIONS` de propósito: aquela lista é a matriz do
 * `POST .../reply`, tipada em `CaseHumanAction`, e esta ação não é uma resposta —
 * é um encerramento por outra rota (`POST .../close`), com nota obrigatória. Um
 * caso que a vida já resolveu (o cliente comprou em outro lugar, o problema
 * passou sozinho) não podia ser fechado sem mentir para o cliente, porque as
 * três ações acima todas avisam alguém.
 */
export const CASE_CLOSE_WITHOUT_REPLY = {
  action: "closed_without_reply",
  label: "Close without notifying the customer",
  help: "Removes the case from the queue without sending anything: the customer doesn't receive any message.",
} as const;

export type CasePanelAction = CaseHumanAction | typeof CASE_CLOSE_WITHOUT_REPLY.action;

const EVENT_LABEL: Record<CaseEvent["kind"], string> = {
  opened: "The AI opened the case",
  human_replied: "You responded",
  lead_asked: "The AI asked the customer",
  lead_provided: "The customer responded",
  lead_unresponsive: "The customer didn't respond in time",
  resolved: "Completed",
  escalated: "Switched to human support",
  cancelled: "Canceled",
  // Os dois que faltavam e o que nasce com a 0292. `Record<CaseEvent["kind"],
  // string>` é o que os cobra: acrescentar um kind no union do cliente sem
  // rótulo aqui para de compilar, em vez de virar enum cru na tela.
  agent_noted: "The AI logged what happened",
  alert_sent: "We notified support on WhatsApp",
};

const HUMAN_ACTION_LABEL: Record<CaseHumanAction, string> = {
  resolved: "You completed the case",
  need_lead_info: "You asked the customer for information",
  escalate: "You decided to hand off to human support",
};

/** Traduz um evento da timeline pra uma frase pt-br — nunca o enum cru. */
export function caseEventLabel(
  event: Pick<CaseEvent, "kind" | "actor_kind" | "human_action"> & {
    source?: string | null;
    fora_da_fronteira?: string | null;
  },
): string {
  if (event.kind === "opened" && event.actor_kind === "system") {
    return "The system opened the case automatically";
  }
  // Pelo WhatsApp de avisos não há usuário logado: "Você ..." atribuiria a
  // decisão a quem estiver olhando a tela.
  if (event.kind === "human_replied" && event.source === "whatsapp") {
    return "The team replied via WhatsApp";
  }
  if (event.kind === "human_replied" && event.human_action) {
    return HUMAN_ACTION_LABEL[event.human_action];
  }
  if (event.kind === "lead_provided" && event.fora_da_fronteira === "true") {
    return "The customer replied outside the current service (no WhatsApp notice)";
  }
  return EVENT_LABEL[event.kind] ?? "Case update";
}
