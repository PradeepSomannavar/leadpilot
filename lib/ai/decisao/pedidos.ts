
import type { InboxKind } from "@/lib/agent-engine/db/repository";
import { costCents } from "@/lib/agent-engine/edge/llm/pricing";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import { scrubMessage } from "@/lib/sentry/scrub";
import type { createAdminClient } from "@/lib/supabase/admin";

import { MODELO_DO_JEV, type FalhaDaDecisao, type Pergunta, type Resposta } from "./cliente";
import type { ConfigDoJev, EstadoQuePergunta } from "./config";
import { podeTentar, registrarFalha, registrarSucesso } from "./disjuntor";
import { decidirNoPonto, type DependenciasDoPonto } from "./ponto";
import {
  estadoEfetivoDaTarefa,
  PEDIDOS_DO_CLIENTE,
  TAREFA_DO_PEDIDO_DE_HUMANO,
  TAREFA_DO_PEDIDO_PARA_PARAR,
} from "./tarefas";
import { codigoDoErroDoJev } from "./textos";

type Admin = ReturnType<typeof createAdminClient>;

export const TAREFAS_DOS_PEDIDOS = [TAREFA_DO_PEDIDO_DE_HUMANO, TAREFA_DO_PEDIDO_PARA_PARAR] as const;
export type IdDoPedido = (typeof TAREFAS_DOS_PEDIDOS)[number]["id"];


export const CORTE_DO_PEDIDO = { humano: 0.9, opt_out: 0.8 } as const satisfies Record<IdDoPedido, number>;


const RULE_SAID_NO = "nao";

const QUESTIONS: Record<IdDoPedido, Pergunta> = {
  humano: {
    tipo: "noul",
    instrucao:
      "Does the customer's LAST message ask to be served by a person, not by the automated assistant, in any language?",
    criterios: {
      true: "Asks to talk to a person, an agent, the owner, the manager or someone real, or says they don't want to talk to a robot.",
      false: "Anything else: a question, request, complaint or compliment, without asking to talk to a person.",
    },
  },
  opt_out: {
    tipo: "noul",
    instrucao: "Does the customer's LAST message ask to stop receiving messages from this company, in any language?",
    criterios: {
      true: "Asks not to be contacted anymore: stop sending messages, leave the list, unsubscribe, receive nothing else.",
      false:
        "Anything else — including stopping or leaving in another sense, like stopping a pain, leaving early or canceling an order.",
    },
  },
};


export const AVISOS_DOS_PEDIDOS = {
  humano: {
    kind: "jev_pedido_de_humano",
    titulo: "A client seems to be asking to talk to a person",
    corpo:
      "Jev detected, in a client's message, a request to talk to a person that today's rule didn't recognize. Open the conversation and check whether someone on the team has already taken over — Jev doesn't hand off the conversation by itself.",
  },
  opt_out: {
    kind: "jev_parar_de_receber",
    titulo: "A client seems to be asking to stop receiving messages",
    corpo:
      "Jev detected, in a client's message, a request to stop receiving messages that today's rule didn't recognize. Open the conversation and check. If the client really wants to stop receiving messages, take over the conversation so the assistant stops replying, and ask them to reply STOP — that is how the contact gets blocked. Jev never blocks anyone.",
  },
} as const satisfies Record<IdDoPedido, { kind: InboxKind; titulo: string; corpo: string }>;


export const AVISOS_DA_REGRA = {
  humano: {
    kind: "jev_pedido_de_humano",
    titulo: "A client asked to talk to a person in a voice message",
    corpo:
      "Today's rule recognized, in the transcription of a client's voice message, a request to talk to a person. Open the conversation and check whether someone on the team has already taken over — the transcription doesn't hand off the conversation or silence the assistant.",
  },
  opt_out: {
    kind: "jev_parar_de_receber",
    titulo: "A client asked to stop receiving messages in a voice message",
    corpo:
      "Today's rule recognized, in the transcription of a client's voice message, a request to stop receiving messages. Open the conversation and check. Transcribing a voice message doesn't block the contact: if the client really wants to stop receiving messages, take over the conversation so the assistant stops replying, and ask them to reply STOP — that is how the contact gets blocked.",
  },
} as const satisfies Record<IdDoPedido, { kind: InboxKind; titulo: string; corpo: string }>;


export type RegraPegou = Readonly<Record<IdDoPedido, boolean>>;


export interface FatosDoTurno {

  atendimentoExterno: boolean;

  sessaoTemQuemAtenda: boolean;

  iaPodeResponder: boolean;
  /** O contato já foi bloqueado — pelo STOP do próprio cliente, o único caminho do bloqueio no produto. */
  contatoBloqueado: boolean;

  contatoComUmaPessoa: boolean;

  grupo: boolean;
}


export function turnoRodaria(f: FatosDoTurno): boolean {
  return (
    !f.atendimentoExterno &&
    f.sessaoTemQuemAtenda &&
    f.iaPodeResponder &&
    !f.contatoBloqueado &&
    !f.contatoComUmaPessoa &&
    !f.grupo
  );
}

export interface PedidoAPerguntar {
  id: IdDoPedido;
  estado: EstadoQuePergunta;
  pergunta: Pergunta;
}


export function pedidosAPerguntar(config: ConfigDoJev, ruleMatched: RegraPegou): PedidoAPerguntar[] {
  return TAREFAS_DOS_PEDIDOS.flatMap((task) => {
    const state = estadoEfetivoDaTarefa(config, task);
    return state === "desligada" || ruleMatched[task.id] ? [] : [{ id: task.id, estado: state, pergunta: QUESTIONS[task.id] }];
  });
}


export function rotuloDoPedido(id: IdDoPedido, noul: number): "sim" | "nao" {
  return noul >= CORTE_DO_PEDIDO[id] ? "sim" : "nao";
}


function yesProbability(response: Resposta | undefined): number | null {
  if (response?.tipo !== "noul") return null;
  return Number.isFinite(response.noul) && response.noul >= 0 && response.noul <= 1 ? response.noul : null;
}

export interface EntradaDosPedidos {
  organizationId: string;
  conversationId: string;
  messageId: string;
  contactId: string | null;

  agentId: string | null;

  mensagem: string;

  idioma: Idioma;
  config: ConfigDoJev;
  regraPegou: RegraPegou;
  turno: FatosDoTurno;
}

export interface PedidoRespondido {
  id: IdDoPedido;
  estado: EstadoQuePergunta;

  noul: number;
  rotulo: "sim" | "nao";
}


export interface PedidosObservados {
  entrada: EntradaDosPedidos;

  respondidos: PedidoRespondido[];

  nova: boolean;
}


export async function observarPedidos(
  admin: Admin,
  e: EntradaDosPedidos,
  deps: DependenciasDoPonto = {},
): Promise<PedidosObservados> {
  const nothing: PedidosObservados = { entrada: e, respondidos: [], nova: false };


  if (e.contactId) {
    try {
      const { data } = await admin
        .from("contacts")
        .select("is_personal")
        .eq("organization_id", e.organizationId)
        .eq("id", e.contactId)
        .maybeSingle();
      if ((data as { is_personal?: boolean } | null)?.is_personal === true) return nothing;
    } catch {
      // Sem a leitura não há veredito: segue o caminho de sempre, que decide
      // pelo turno — hoje, pessoal não tem turno (etapa 6).
    }
  }
  try {
    if (e.mensagem.trim() === "" || !turnoRodaria(e.turno)) return nothing;
    const toAsk = pedidosAPerguntar(e.config, e.regraPegou);
    if (toAsk.length === 0) return nothing;

    const target = { organizationId: e.organizationId, tarefa: PEDIDOS_DO_CLIENTE.purpose };
    if (!podeTentar(target)) return nothing;

    const questions: { [id in IdDoPedido]?: Pergunta } = {};
    for (const p of toAsk) questions[p.id] = p.pergunta;
    const r = await decidirNoPonto(
      { organizationId: e.organizationId, estado: scrubMessage(e.mensagem), perguntas: questions },
      deps,
    );
    if (!r.ok) {
      registrarFalha(target, r.motivo, Date.now(), r.retryAfterMs);
      if (r.motivo !== "sem_credencial") {
        logger.warn("Jev não respondeu sobre os pedidos do cliente; nada muda no atendimento", {
          organization_id: e.organizationId,
          motivo: r.motivo,
        });
      }
      if (r.exigeAcao) await saveActionableFailure(admin, e, r);
      return nothing;
    }

    const answered = toAsk.flatMap(({ id, estado: state }) => {
      const noul = yesProbability(r.respostas[id]);
      return noul === null ? [] : [{ id, estado: state, noul, rotulo: rotuloDoPedido(id, noul) }];
    });
    if (answered.length < toAsk.length) {
      registrarFalha(target, "resposta_ilegivel", Date.now());
      logger.warn("Jev respondeu a um pedido do cliente fora de uma probabilidade", {
        organization_id: e.organizationId,
      });
    } else {
      registrarSucesso(target);
    }
    const newItem = await save(admin, e, answered, r);
    return { entrada: e, respondidos: answered, nova: newItem };
  } catch (error) {
    logger.warn("Jev não pôde ser perguntado sobre os pedidos do cliente", {
      organization_id: e.organizationId,
      erro: error instanceof Error ? error.name : typeof error,
    });
    return nothing;
  }
}


async function save(
  admin: Admin,
  e: EntradaDosPedidos,
  answered: readonly PedidoRespondido[],
  r: { modelo: string; latenciaMs: number; uso: { tokensDeEntrada: number; tokensDeSaida: number } },
): Promise<boolean> {
  let newItem = false;
  if (answered.length > 0) {
    const { error } = await admin.from("jev_observacoes").insert(
      answered.map((p) => ({
        organization_id: e.organizationId,
        tarefa: p.id,
        estado: p.estado,
        conversation_id: e.conversationId,
        message_id: e.messageId,
        rotulo_jev: p.rotulo,
        probabilidade_jev: p.noul,
        rotulo_atual: RULE_SAID_NO,
        modelo: r.modelo,
        latencia_ms: r.latenciaMs,
      })),
    );


    newItem = error === null || error.code !== "23505";
    if (error && error.code !== "23505") {
      logger.warn("resposta do Jev sobre os pedidos do cliente não foi gravada", {
        organization_id: e.organizationId,
        erro: error.message.slice(0, 200),
      });
    }
  }
  const { error: costErr } = await admin.from("llm_calls").insert({
    organization_id: e.organizationId,
    contact_id: e.contactId,
    agent_id: e.agentId,
    purpose: PEDIDOS_DO_CLIENTE.purpose,
    provider: "typesafe",
    model: `typesafe/${r.modelo}`,
    input_tokens: r.uso.tokensDeEntrada,
    output_tokens: r.uso.tokensDeSaida,


    cost_cents: costCents(r.modelo, {
      inputTokens: r.uso.tokensDeEntrada,
      outputTokens: r.uso.tokensDeSaida,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    }),
    latency_ms: r.latenciaMs,
    status: "ok",


    origem_da_escolha: answered.some((p) => p.estado === "decidindo") ? "jev" : "jev_observacao",
  });
  if (costErr) {
    logger.warn("custo do Jev nos pedidos do cliente não foi gravado", {
      organization_id: e.organizationId,
      erro: costErr.message.slice(0, 200),
    });
  }
  return newItem;
}


export interface OClimaDaMensagem {

  chamouUmaPessoa: boolean;
}


export interface AConversaAgora {

  encerrada: boolean;

  comUmaPessoa: boolean;
}


export async function avisarAEquipe(
  admin: Admin,
  o: PedidosObservados,
  sentiment: OClimaDaMensagem,
  readConversation: () => Promise<AConversaAgora | null>,
): Promise<void> {
  if (!o.nova) return;
  const e = o.entrada;
  const toNotify = o.respondidos.filter(
    (p) => p.estado === "decidindo" && p.rotulo === "sim" && !(p.id === "humano" && sentiment.chamouUmaPessoa),
  );
  if (toNotify.length === 0) return;

  const conversation = await readConversation().catch(() => null);
  for (const p of toNotify) {
    if (conversation?.encerrada === true) continue;
    if (p.id === "humano" && conversation?.comUmaPessoa === true) continue;
    await saveCentralNotification(admin, e, AVISOS_DOS_PEDIDOS[p.id]);
  }
}


export async function avisarPelaRegra(
  admin: Admin,
  e: { organizationId: string; conversationId: string; idioma: Idioma },
  ids: readonly IdDoPedido[],
  readConversation: () => Promise<AConversaAgora | null>,
): Promise<void> {
  if (ids.length === 0) return;
  const conversation = await readConversation().catch(() => null);
  for (const id of ids) {
    if (conversation?.encerrada === true) continue;
    if (id === "humano" && conversation?.comUmaPessoa === true) continue;
    await saveCentralNotification(admin, e, AVISOS_DA_REGRA[id]);
  }
}


async function saveCentralNotification(
  admin: Admin,
  e: { organizationId: string; conversationId: string; idioma: Idioma },
  warning: { kind: InboxKind; titulo: string; corpo: string },
): Promise<void> {
  const text = { title: traduzir(warning.titulo, e.idioma), body: traduzir(warning.corpo, e.idioma) };
  try {
    const { error } = await admin.from("agent_inbox_items").insert({
      organization_id: e.organizationId,
      kind: warning.kind,
      severity: "warn",
      ...text,
      ref_kind: "conversation",
      ref_id: e.conversationId,
    });
    if (error === null) return;
    if (error.code !== "23505") {
      logger.warn("aviso do pedido do cliente na Central não foi gravado", {
        organization_id: e.organizationId,
        erro: error.message.slice(0, 200),
      });
      return;
    }
    const { error: reopenError } = await admin
      .from("agent_inbox_items")
      .update({ status: "open", resolved_at: null, created_at: new Date().toISOString(), ...text })
      .eq("organization_id", e.organizationId)
      .eq("kind", warning.kind)
      .eq("ref_kind", "conversation")
      .eq("ref_id", e.conversationId);
    if (reopenError) {
      logger.warn("aviso do pedido do cliente na Central não foi reaberto", {
        organization_id: e.organizationId,
        erro: reopenError.message.slice(0, 200),
      });
    }
  } catch (error) {
    logger.warn("aviso do pedido do cliente na Central falhou", {
      organization_id: e.organizationId,
      erro: error instanceof Error ? error.name : typeof error,
    });
  }
}


async function saveActionableFailure(admin: Admin, e: EntradaDosPedidos, failure: FalhaDaDecisao): Promise<void> {
  const { error } = await admin.from("llm_calls").insert({
    organization_id: e.organizationId,
    contact_id: e.contactId,
    agent_id: e.agentId,
    purpose: PEDIDOS_DO_CLIENTE.purpose,
    provider: "typesafe",
    model: `typesafe/${MODELO_DO_JEV}`,
    input_tokens: 0,
    output_tokens: 0,
    cost_cents: 0,
    latency_ms: failure.latenciaMs ?? null,
    status: "erro",
    error_code: codigoDoErroDoJev(failure.motivo),
    http_status: failure.status,
    origem_da_escolha: "jev_observacao",
  });
  if (error) {
    logger.warn("falha do Jev nos pedidos do cliente não foi gravada", {
      organization_id: e.organizationId,
      erro: error.message.slice(0, 200),
    });
  }
}
