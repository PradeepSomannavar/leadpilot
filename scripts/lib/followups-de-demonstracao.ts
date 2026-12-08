



import {
  WAIT_MS,
  WAIT_NODE,
  END_NODE,
  START_NODE,
  MESSAGE_NODE,
  REPLY_NODE,
  REPLY_DEADLINE_MS,
} from "./grafo-de-demonstracao";


export const DEMO_POINTER = {
  name: "Contact follow-up (demo)",
  handoff_policy: "pause",
  trigger_config: { kind: "manual" },
} as const;





export type StepOrigin =

  | "motor"
  /** o worker que concluiu o envio da mensagem */
  | "envio"
  /** uma pessoa assumiu a conversa (`ai.handoff_triggered`, drenado pela reatividade) */
  | "atendimento_humano";

export interface DemoStep {
  origem: StepOrigin;
  node_id: string;
  event_type: string;
  payload: Record<string, unknown>;
  idempotency_key: string;
  created_at: string;
}

export interface EnrollmentState {
  status: "active" | "waiting_reply" | "paused_handoff" | "completed";
  current_node_id: string;
  steps_taken: number;
  next_eval_at: string | null;
  outcome: "exhausted" | null;
  started_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface DemoEnrollment {
  contato: { nome: string; telefone: string };
  estado: EnrollmentState;

  passos(enrollmentId: string): DemoStep[];
}

const MINUTE = 60_000;
const TIME = 60 * MINUTE;

const TICK = MINUTE;

const SEND = 30_000;

const iso = (ms: number) => new Date(ms).toISOString();


class Trail {
  private relogio: number;
  private dados = 0;
  private readonly montadores: Array<(enrollmentIdLocal: string) => DemoStep> = [];

  constructor(readonly inicio: number) {
    this.relogio = inicio;
  }

  get agora(): number {
    return this.relogio;
  }

  get passosDados(): number {
    return this.dados;
  }

  passo(
    origin: Exclude<StepOrigin, "atendimento_humano">,
    node_id: string,
    event_type: string,
    afterOf: number,
    payload: (when: number) => Record<string, unknown> = () => ({}),
  ): this {
    this.relogio += afterOf;
    const whenLocal = this.relogio;
    const idempotency_key = `${node_id}:${this.dados}`;
    this.dados += 1;
    this.montadores.push(() => ({
      origem: origin,
      node_id,
      event_type,
      payload: payload(whenLocal),
      idempotency_key,
      created_at: iso(whenLocal),
    }));
    return this;
  }

  atendimentoHumano(node_id: string, afterOfLocal: number, idOfEvent: string, statusPrevious: string): this {
    this.relogio += afterOfLocal;
    const whenLocal2 = this.relogio;
    this.montadores.push((enrollmentIdLocal2) => ({
      origem: "atendimento_humano",
      node_id,
      event_type: "handoff_paused",
      payload: { prior_status: statusPrevious },
      idempotency_key: `reactivity:${idOfEvent}:${enrollmentIdLocal2}:handoff_paused`,
      created_at: iso(whenLocal2),
    }));
    return this;
  }

  passos(enrollmentIdLocal3: string): DemoStep[] {
    return this.montadores.map((build) => build(enrollmentIdLocal3));
  }
}


function startWaiting(start: number): Trail {
  return new Trail(start)
    .passo("motor", START_NODE, "node_advanced", TICK, () => ({ next_node_id: WAIT_NODE }))
    .passo("motor", WAIT_NODE, "wait_started", TICK, (t) => ({ next_eval_at: iso(t + WAIT_MS) }));
}


function sendAndWaitForReply(trail: Trail): Trail {
  return trail
    .passo("motor", WAIT_NODE, "node_advanced", WAIT_MS + TICK, () => ({ next_node_id: MESSAGE_NODE }))
    .passo("motor", MESSAGE_NODE, "turn_enqueued", TICK, () => ({
      purpose: "send_message",
      wake_status: "active",
    }))
    .passo("envio", MESSAGE_NODE, "action_sent", SEND)
    .passo("motor", REPLY_NODE, "wait_started", TICK, (t) => ({
      next_eval_at: iso(t + REPLY_DEADLINE_MS),
      wake_status: "waiting_reply",
    }));
}


export function demoEnrollments(nowMs: number, idOfEventOfCustomerService: string): DemoEnrollment[] {

  const clock = startWaiting(nowMs - 18 * TIME);


  const reply = sendAndWaitForReply(startWaiting(nowMs - WAIT_MS - 8 * TIME));


  const paused = startWaiting(nowMs - 10 * TIME).atendimentoHumano(
    WAIT_NODE,
    7 * TIME,
    idOfEventOfCustomerService,
    "active",
  );


  const completed = sendAndWaitForReply(startWaiting(nowMs - WAIT_MS - REPLY_DEADLINE_MS - 6 * TIME))
    .passo("motor", REPLY_NODE, "node_advanced", REPLY_DEADLINE_MS + TICK, () => ({ next_node_id: END_NODE }))
    .passo("motor", END_NODE, "flow_completed", TICK, () => ({ outcome: "exhausted", cancel_reason: null }));

  return [
    {
      contato: { nome: "Follow-up · aguardando o relógio", telefone: "+5511970000101" },
      estado: {
        status: "active",
        current_node_id: WAIT_NODE,
        steps_taken: clock.passosDados,
        next_eval_at: iso(clock.agora + WAIT_MS),
        outcome: null,
        started_at: iso(clock.inicio),
        updated_at: iso(clock.agora),
        completed_at: null,
      },
      passos: (id) => clock.passos(id),
    },
    {
      contato: { nome: "Follow-up · esperando resposta", telefone: "+5511970000102" },
      estado: {
        status: "waiting_reply",
        current_node_id: REPLY_NODE,
        steps_taken: reply.passosDados,
        next_eval_at: iso(reply.agora + REPLY_DEADLINE_MS),
        outcome: null,
        started_at: iso(reply.inicio),
        updated_at: iso(reply.agora),
        completed_at: null,
      },
      passos: (id) => reply.passos(id),
    },
    {
      contato: { nome: "Follow-up · pausado por atendimento", telefone: "+5511970000103" },
      estado: {
        status: "paused_handoff",
        current_node_id: WAIT_NODE,
        steps_taken: paused.passosDados,
        next_eval_at: null,
        outcome: null,
        started_at: iso(paused.inicio),
        updated_at: iso(paused.agora),
        completed_at: null,
      },
      passos: (id) => paused.passos(id),
    },
    {
      contato: { nome: "Follow-up · concluído", telefone: "+5511970000104" },
      estado: {
        status: "completed",
        current_node_id: END_NODE,
        steps_taken: completed.passosDados,
        next_eval_at: null,
        outcome: "exhausted",
        started_at: iso(completed.inicio),
        updated_at: iso(completed.agora),
        completed_at: iso(completed.agora),
      },
      passos: (id) => completed.passos(id),
    },
  ];
}
