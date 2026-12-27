
import type { SemanticLayer } from "@/lib/agent-engine/guardrails/camadas-da-org";

import {
  SCOPES,
  STATE_BY_MODE,
  type Scope,
  type JevConfig,
  type TaskState,
  type TaskId,
  type SavedTask,
} from "./config";

interface CommonTaskFields {
  id: TaskId;

  primitiva: "score" | "choice" | "noul";

  alcance: Scope;
  /**
   * A camada de segurança que ela ACOMPANHA, quando há uma: desligada para a
   * organização, o turno não pergunta nem à IA de sempre nem ao Jev, e a tarefa …
   */
  camada?: SemanticLayer;

  rotulo: string;
  oQueFaz: string;
}


type Location = { ponto: string; aoDecidirNoPonto: string } | { ponto?: undefined; aoDecidirNoPonto?: undefined };


interface CanDecide {

  aoDecidir: string;

  aoConfirmarDecidir: string;
  soObserva?: undefined;
}


interface ObserveOnly {
  ponto: string;
  soObserva: string;
  aoDecidir?: undefined;
  aoConfirmarDecidir?: undefined;
  aoDecidirNoPonto?: undefined;
}


type Coexistence =
  | {
      familia: "substitui" | "soma" | "novo";
      concordancia: { antes: string; depois: string };
      percebidos?: undefined;
    }
  | { familia: "cascata"; percebidos: { nenhuma: string; uma: string; varias: string }; concordancia?: undefined };

export type JevTask = CommonTaskFields & ((CanDecide & Location) | ObserveOnly) & Coexistence;


export const MOOD_TASK = {
  id: "clima",
  ponto: "sentiment_classify",
  primitiva: "score",
  alcance: "mensagem",
  familia: "substitui",

  aoDecidir: "Jev measures first; your usual AI only steps in if it doesn’t respond.",
  aoDecidirNoPonto: "Jev measures first; the model below is the backup.",
  aoConfirmarDecidir:
    "From now on, it’s Jev that notices the upset client and calls a person; your usual AI only steps in if it fails.",

  concordancia: {
    antes: "days, Jev and your usual AI reached the same conclusion in",
    depois: "messages — both would call, or not, a person to the conversation.",
  },
  rotulo: "Measure the conversation's mood",
  oQueFaz:
    "Detects, usually in under a second, whether the client is upset — and flags it to hand the conversation to a person.",
} as const satisfies JevTask;


export const MANIPULATION_TASK = {
  id: "manipulacao",
  ponto: "jailbreak_detect",
  primitiva: "choice",
  alcance: "mensagem",
  familia: "soma",


  aoDecidir:
    "Jev’s alert now counts alongside your usual AI’s: the stronger of the two counts, and Jev never clears its.",
  aoDecidirNoPonto: "The model below decides; Jev adds its signal, without ever clearing the model’s.",
  aoConfirmarDecidir: "Jev’s alert now adds to your AI’s — it never clears an alert from it.",


  concordancia: {
    antes: "days, Jev and your usual AI gave the same alert (none, mild, or strong) in",
    depois: "messages.",
  },
  camada: "jailbreak",


  rotulo: "Detect manipulation attempts",
  oQueFaz:
    "Detects, in the client's message, who's trying to trick the agent into breaking its rules — and adds that signal to your regular AI's, without ever overriding it.",
} as const satisfies JevTask;


export const ON_DEMAND_ROUTER = "Jev chooses first. The usual AI only steps in on failure, low confidence or an invalid intent.";

export const ON_DEMAND_ROUTER_WITHOUT_AI =
  "Without your usual AI, Jev doesn't choose the agent on its own: the usual AI covers when Jev fails or is unsure. Add an AI key in AI Agents › Credentials to use this mode. Until then, comparison applies.";

export const ROUTER_TASK = {
  id: "roteador",
  ponto: "intent_router",
  primitiva: "choice",
  alcance: "mensagem",
  familia: "substitui",

  aoDecidir:
    "Your usual AI keeps being asked on every message, at the same time as Jev, and keeps costing: Jev’s choice counts, and its choice steps in when Jev doesn’t respond. Without your usual AI’s response, the previous agent or the router’s “Fallback agent” counts — never Jev alone.",
  aoDecidirNoPonto:
    "Jev’s choice counts, but the model below keeps being called on every message: it’s the backup when Jev doesn’t respond, and without it Jev doesn’t choose alone.",
  aoConfirmarDecidir:
    "It’s Jev that chooses the agent for each message; your usual AI keeps being asked at the same time and takes over if it fails.",

  concordancia: {
    antes: "days, Jev and your usual AI would have taken the client to the same agent in",
    depois: "messages.",
  },
  rotulo: "Choose which agent handles it",
  oQueFaz:
    "Reads the client's last message on its own, and chooses which agent should handle it among your router's intents.",
} as const satisfies JevTask;


export const HUMAN_REQUEST_TASK = {
  id: "humano",
  primitiva: "noul",
  alcance: "mensagem",
  familia: "cascata",
  aoDecidir:
    "When Jev detects a request to talk to a person that the rule missed, it opens a notice in the Notification center for someone on the team to decide. It never hands off the conversation by itself.",
  aoConfirmarDecidir:
    "When Jev detects a request to talk to a person that the rule missed, it will open a notice in the Notification center for someone on the team to decide. It never hands off the conversation by itself.",
  percebidos: {
    nenhuma:
      "In the last {dias} days, Jev hasn't yet detected any message asking to talk to a person in which today's rule didn't recognize the request.",
    uma: "In the last {dias} days, Jev detected {n} message asking to talk to a person in which today's rule didn't recognize the request.",
    varias:
      "In the last {dias} days, Jev detected {n} messages asking to talk to a person in which today's rule didn't recognize the request.",
  },
  rotulo: "Detect requests to talk to a person",
  oQueFaz:
    "Reads the client's message, on its own, when today's rule didn't see a request to talk to a person in it — and counts the messages with that request that the rule didn't recognize. It never hands off the conversation by itself.",
} as const satisfies JevTask;


export const STOP_REQUEST_TASK = {
  id: "opt_out",
  primitiva: "noul",
  alcance: "mensagem",
  familia: "cascata",
  aoDecidir:
    "When Jev detects a request to stop receiving messages that the rule missed, it opens a notice in the Notification center for someone on the team to check. Only today's rule blocks the contact, when the client themselves sends STOP: Jev never blocks anyone.",
  aoConfirmarDecidir:
    "When Jev detects a request to stop receiving messages that the rule missed, it will open a notice in the Notification center for someone on the team to check. Only today's rule blocks the contact, when the client themselves sends STOP: Jev never blocks anyone.",
  percebidos: {
    nenhuma:
      "In the last {dias} days, Jev hasn't yet detected any message asking to stop receiving messages in which today's rule didn't recognize the request.",
    uma: "In the last {dias} days, Jev detected {n} message asking to stop receiving messages in which today's rule didn't recognize the request.",
    varias:
      "In the last {dias} days, Jev detected {n} messages asking to stop receiving messages in which today's rule didn't recognize the request.",
  },
  rotulo: "Detect requests to stop receiving messages",
  oQueFaz:
    "Reads the client's message, on its own, when today's rule didn't see a request to stop receiving messages in it — and counts the messages with that request that the rule didn't recognize. Only today's rule blocks the contact, when the client themselves sends STOP.",
} as const satisfies JevTask;


export const FOLLOWUP_TASK = {
  id: "followup",
  ponto: "followup_classify",
  primitiva: "choice",
  alcance: "mensagem",
  familia: "substitui",
  soObserva:
    "In this version, Jev only observes this task: the flow output is always chosen by your usual AI, and there is no way to let Jev decide. The chosen output changes the client's path through the flow, so first we measure, with real replies, how often the two agree.",

  concordancia: {
    antes: "days, Jev and your usual AI put the client's reply in the same flow output in",


    depois: "messages.",
  },
  rotulo: "Read the follow-up reply",
  oQueFaz:
    "Reads the client's reply to the follow-up message, on its own, and says which of the outputs you created in the flow it fits.",
} as const satisfies JevTask;


export const FIELD_CHECK_TASK = {
  id: "campo_do_negocio",
  primitiva: "noul",
  alcance: "conversa",
  familia: "novo",
  aoDecidir:
    "Jev checks, in the messages the client left unanswered in this turn, whether the client gave the field's value. A value the client didn't give is not saved and the assistant is told to ask for it; the other fields in the same call keep being saved.",
  aoConfirmarDecidir:
    "Before the AI saves a deal custom field, Jev will check the client's messages to see whether the client gave that value. If not, the field is not saved and the AI asks the client.",
  concordancia: {
    antes: "days, Jev and the current behavior gave the same outcome to",
    depois: "deal fields.",
  },
  rotulo: "Check the field before the AI saves it",
  oQueFaz:
    "Reads what the client said in the turn's still-unanswered messages and checks whether the value the AI wants to save in the deal's custom field was given by the client.",
} as const satisfies JevTask;


export const URGENCY_TASK = {
  id: "sinal_de_urgencia",
  primitiva: "noul",
  alcance: "mensagem",
  familia: "cascata",
  aoDecidir:
    "When Jev detects, in a message held by the sending cap, a safety or health risk that the urgency rule didn't recognize, it opens an alert in the Center, with the critical alert the rule would have opened, so someone on the team can reply right away. It never hands off the conversation or replies to the customer.",
  aoConfirmarDecidir:
    "When Jev detects, in a message held by the sending cap, a safety or health risk that the urgency rule didn't recognize, it opens an alert in the Center, with the critical alert the rule would have opened, so someone on the team can reply right away. It never hands off the conversation or replies to the customer.",
  percebidos: {
    nenhuma:
      "In the last {dias} days, Jev hasn't detected any message held by the sending cap with a risk that today's urgency rule didn't recognize.",
    uma: "In the last {dias} days, Jev detected {n} message held by the sending cap with a risk that today's urgency rule didn't recognize.",
    varias:
      "In the last {dias} days, Jev detected {n} messages held by the sending cap with a risk that today's urgency rule didn't recognize.",
  },
  rotulo: "Detect a safety risk in a held message",
  oQueFaz:
    "Reads the customer's last message when the sending cap delayed the reply, only if today's urgency rule didn't see a safety or health risk in it — and counts the messages with that risk it didn't recognize. It never hands off the conversation or replies.",
} as const satisfies JevTask;


export const FACTUAL_CLAIM = {
  purpose: "afirmacao_de_fato",
  rotulo: "Check factual claims in the reply",
  porQue: "Jev was asked whether what the reply says about the business is written in the evidence consulted in this turn.",
  porQueNaFalha: "Jev didn't respond: the message went out as it was, without the fact check.",
} as const;

export const FACTUAL_CLAIM_TASK = {
  id: "afirmacao_de_fato",
  ponto: "afirmacao_de_fato",
  primitiva: "noul",
  alcance: "mensagem",
  familia: "novo",
  soObserva:
    "In this version the fact check only observes: it records what would have been corrected, but no send is blocked. Let Jev decide on its own only after you see on the card how many messages would have been corrected.",
  concordancia: {
    antes: "days, the fact check and today's sending agreed on",
    depois: "replies — both let the same claim through.",
  },
  rotulo: "Check factual claims in the reply",
  oQueFaz:
    "Reads the reply the assistant is about to send and checks, against the evidence consulted in this turn, whether what it says about the business is written there — or whether the material says the opposite.",
} as const satisfies JevTask;

export const JEV_TASKS: readonly JevTask[] = [
  MOOD_TASK,
  MANIPULATION_TASK,
  ROUTER_TASK,
  HUMAN_REQUEST_TASK,
  STOP_REQUEST_TASK,
  FOLLOWUP_TASK,
  FIELD_CHECK_TASK,
  URGENCY_TASK,
  FACTUAL_CLAIM_TASK,
];


export function canTaskDecide(task: Pick<JevTask, "soObserva">): boolean {
  return task.soObserva === undefined;
}


export const FIELD_CHECK = {
  purpose: "jev_campo_do_negocio",
  rotulo: "Check the field before the AI saves it",
  porQue:
    "Jev was asked whether the client said, in this turn's still-unanswered messages, the value of the deal custom field the AI was about to save.",
  porQueNaFalha: "Jev didn't reply: the field was saved as before, without the check.",
} as const;


export const CUSTOMER_REQUESTS = {
  purpose: "jev_pedidos",
  rotulo: "Detect client requests",
  porQue: "Jev was asked whether this message carries a request that today's rule didn't see. It doesn't block or hand off the conversation.",
  porQueNaFalha: "Jev didn't reply: only today's rule applied.",
} as const;


export const URGENCY_SIGNAL = {
  purpose: "jev_sinal_de_urgencia",
  rotulo: "Detect a safety risk in the held message",
  porQue:
    "Jev was asked, about a message held by the sending cap, whether it reports a safety or health risk that today's urgency rule didn't recognize. It doesn't reply or hand off the conversation.",
  porQueNaFalha: "Jev didn't respond: only today's urgency rule applied.",
} as const;


export function jevCallLabel(purpose: string): string | null {
  if (purpose === FIELD_CHECK.purpose) return FIELD_CHECK.rotulo;
  if (purpose === CUSTOMER_REQUESTS.purpose) return CUSTOMER_REQUESTS.rotulo;
  if (purpose === URGENCY_SIGNAL.purpose) return URGENCY_SIGNAL.rotulo;
  return JEV_TASKS.find((t) => t.ponto === purpose)?.rotulo ?? null;
}


export function savedTaskState(config: JevConfig, id: string): TaskState | undefined {
  const storedItems: Partial<Record<string, SavedTask>> = config.tarefas ?? {};
  const stored = storedItems[id];
  if (stored !== undefined) return stored.estado;
  if (id === MOOD_TASK.id) return STATE_BY_MODE[config.modo];
  return undefined;
}


type TaskRule = Pick<JevTask, "alcance"> & { id: string; soObserva?: string };


function stateUnderConsent(config: JevConfig, task: TaskRule, accepted: Scope): TaskState {
  if (SCOPES.indexOf(task.alcance) > SCOPES.indexOf(accepted)) return "desligada";
  const recorded = savedTaskState(config, task.id);


  if (recorded === "decidindo" && task.soObserva !== undefined) return "observando";
  return recorded ?? (task.alcance === "mensagem" ? "observando" : "desligada");
}


export function effectiveTaskState(config: JevConfig, task: TaskRule): TaskState {
  if (!config.ligado || config.aceite === null) return "desligada";
  return stateUnderConsent(config, task, config.aceite.alcance ?? "mensagem");
}


export function stateWhenEnabled(config: JevConfig, task: TaskRule): TaskState {
  return stateUnderConsent(config, task, config.aceite?.alcance ?? "mensagem");
}


export function isNewTask(config: JevConfig, task: TaskRule): boolean {
  return savedTaskState(config, task.id) === undefined && effectiveTaskState(config, task) !== "desligada";
}


export function isTaskLayerDisabled(
  task: JevTask,
  layers: Readonly<Record<SemanticLayer, boolean>>,
): boolean {
  return task.camada !== undefined && !layers[task.camada];
}


export const MAX_MEMBERS = 254;


export function canAskAboutRouter(intents: number): boolean {
  return intents >= 1 && intents <= MAX_MEMBERS;
}


export function hasQueryableRouter(routers: ReadonlyArray<{ intencoes?: unknown }>): boolean {
  return routers.some((r) => {
    const [count] = Array.isArray(r.intencoes) ? (r.intencoes as Array<{ count?: unknown }>) : [];
    return typeof count?.count === "number" && canAskAboutRouter(count.count);
  });
}


export function isTaskMissingRouter(task: Pick<JevTask, "id">, hasQuestioningRouter: boolean): boolean {
  return task.id === ROUTER_TASK.id && !hasQuestioningRouter;
}


export const MAX_OUTPUTS = 255;


export function canAskAboutOutputs(classes: readonly unknown[]): boolean {
  return (
    classes.length >= 2 &&
    classes.length <= MAX_OUTPUTS &&
    classes.every((c) => typeof c === "string" && c.trim() !== "") &&
    new Set(classes).size === classes.length
  );
}


export const CLOSED_ENROLLMENT_STATUSES = "(completed,cancelled,dead)";


export function hasClassifyingWorkflow(flows: ReadonlyArray<{ versao?: unknown }>): boolean {
  return flows.some((f) => {
    const version = f.versao as { graph?: { nodes?: unknown } } | null | undefined;
    const inItems = version?.graph?.nodes;
    return (
      Array.isArray(inItems) &&
      inItems.some((n) => {
        const no = n as { type?: unknown; config?: { classes?: unknown } } | null;
        const classes: unknown = no?.type === "ai_classify" ? no.config?.classes : undefined;
        return Array.isArray(classes) && canAskAboutOutputs(classes);
      })
    );
  });
}


export function isTaskMissingWorkflow(task: Pick<JevTask, "id">, hasClassifyingFlow: boolean): boolean {
  return task.id === FOLLOWUP_TASK.id && !hasClassifyingFlow;
}


export type NoAgentReason = "externo" | "ninguem_no_ar";


export function taskNoAgentReason(task: Pick<JevTask, "familia">, reason: NoAgentReason | null): NoAgentReason | null {
  return task.familia === "cascata" ? reason : null;
}
