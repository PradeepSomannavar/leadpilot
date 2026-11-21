/**
 * Tradução leiga (pt-br) dos casos humanos (spec 15) — a superfície onde o
 * atendente vê os bloqueios que a IA não resolve sozinha e devolve a …
 */
import type { CaseEvent, CaseHumanAction, CaseStatus } from "@/hooks/ai/useCases";

/** DO QUE O CASO TRATA — o vocabulário que a IA escolhe e por onde a fila se tria. */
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
  agendamento: "book, reschedule or cancel a time",
  duvida: "a question you couldn't answer",
  problema: "something went wrong, a complaint, unsatisfactory service",
  financeiro: "payment, billing, amount, refund",
  acesso: "grant access, fix a profile, password",
  outro: "doesn't fit any of the above",
};

/** O rótulo de um tipo vindo do banco. */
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

/** A 4ª porta — a que NÃO manda mensagem ao cliente (#3810). */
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
  // string>` é o que os cobra:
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
