



import {
  ESPERA_MS,
  NO_ESPERA,
  NO_FIM,
  NO_INICIO,
  NO_MENSAGEM,
  NO_RESPOSTA,
  PRAZO_DA_RESPOSTA_MS,
} from "./grafo-de-demonstracao";


export const PONTEIRO_DE_DEMONSTRACAO = {
  name: "Contact follow-up (demo)",
  handoff_policy: "pause",
  trigger_config: { kind: "manual" },
} as const;





export type OrigemDoPasso =

  | "motor"
  /** o worker que concluiu o envio da mensagem */
  | "envio"
  /** uma pessoa assumiu a conversa (`ai.handoff_triggered`, drenado pela reatividade) */
  | "atendimento_humano";

export interface PassoDeDemonstracao {
  origem: OrigemDoPasso;
  node_id: string;
  event_type: string;
  payload: Record<string, unknown>;
  idempotency_key: string;
  created_at: string;
}

export interface EstadoDaInscricao {
  status: "active" | "waiting_reply" | "paused_handoff" | "completed";
  current_node_id: string;
  steps_taken: number;
  next_eval_at: string | null;
  outcome: "exhausted" | null;
  started_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface InscricaoDeDemonstracao {
  contato: { nome: string; telefone: string };
  estado: EstadoDaInscricao;

  passos(enrollmentId: string): PassoDeDemonstracao[];
}

const MINUTE = 60_000;
const TIME = 60 * MINUTE;

const TICK = MINUTE;

const SEND = 30_000;

const iso = (ms: number) => new Date(ms).toISOString();


class Trail {
  private relogio: number;
  private dados = 0;
  private readonly montadores: Array<(enrollmentIdLocal: string) => PassoDeDemonstracao> = [];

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
    origin: Exclude<OrigemDoPasso, "atendimento_humano">,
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

  passos(enrollmentIdLocal3: string): PassoDeDemonstracao[] {
    return this.montadores.map((build) => build(enrollmentIdLocal3));
  }
}


function startWaiting(start: number): Trail {
  return new Trail(start)
    .passo("motor", NO_INICIO, "node_advanced", TICK, () => ({ next_node_id: NO_ESPERA }))
    .passo("motor", NO_ESPERA, "wait_started", TICK, (t) => ({ next_eval_at: iso(t + ESPERA_MS) }));
}


function sendAndWaitForReply(trail: Trail): Trail {
  return trail
    .passo("motor", NO_ESPERA, "node_advanced", ESPERA_MS + TICK, () => ({ next_node_id: NO_MENSAGEM }))
    .passo("motor", NO_MENSAGEM, "turn_enqueued", TICK, () => ({
      purpose: "send_message",
      wake_status: "active",
    }))
    .passo("envio", NO_MENSAGEM, "action_sent", SEND)
    .passo("motor", NO_RESPOSTA, "wait_started", TICK, (t) => ({
      next_eval_at: iso(t + PRAZO_DA_RESPOSTA_MS),
      wake_status: "waiting_reply",
    }));
}


export function inscricoesDeDemonstracao(nowMs: number, idOfEventOfCustomerService: string): InscricaoDeDemonstracao[] {

  const clock = startWaiting(nowMs - 18 * TIME);


  const reply = sendAndWaitForReply(startWaiting(nowMs - ESPERA_MS - 8 * TIME));


  const paused = startWaiting(nowMs - 10 * TIME).atendimentoHumano(
    NO_ESPERA,
    7 * TIME,
    idOfEventOfCustomerService,
    "active",
  );


  const completed = sendAndWaitForReply(startWaiting(nowMs - ESPERA_MS - PRAZO_DA_RESPOSTA_MS - 6 * TIME))
    .passo("motor", NO_RESPOSTA, "node_advanced", PRAZO_DA_RESPOSTA_MS + TICK, () => ({ next_node_id: NO_FIM }))
    .passo("motor", NO_FIM, "flow_completed", TICK, () => ({ outcome: "exhausted", cancel_reason: null }));

  return [
    {
      contato: { nome: "Follow-up · aguardando o relógio", telefone: "+5511970000101" },
      estado: {
        status: "active",
        current_node_id: NO_ESPERA,
        steps_taken: clock.passosDados,
        next_eval_at: iso(clock.agora + ESPERA_MS),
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
        current_node_id: NO_RESPOSTA,
        steps_taken: reply.passosDados,
        next_eval_at: iso(reply.agora + PRAZO_DA_RESPOSTA_MS),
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
        current_node_id: NO_ESPERA,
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
        current_node_id: NO_FIM,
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
