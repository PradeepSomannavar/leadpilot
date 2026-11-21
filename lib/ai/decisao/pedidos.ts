/**
 * OS PEDIDOS DO CLIENTE, PERGUNTADOS AO JEV — pedir para falar com uma pessoa,
 * e pedir para parar de receber mensagens. As duas tarefas `cascata`.
 */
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

/**
 * A probabilidade a partir da qual o Jev diz "é um pedido", POR PEDIDO — os dois
 * erros não custam o mesmo.
 */
export const CORTE_DO_PEDIDO = { humano: 0.9, opt_out: 0.8 } as const satisfies Record<IdDoPedido, number>;

/** Por construção a regra de hoje disse não: é só onde o Jev é perguntado. */
const A_REGRA_DISSE_NAO = "nao";

const PERGUNTAS: Record<IdDoPedido, Pergunta> = {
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

/**
 * O aviso de cada pedido na Central, em "Avisar a equipe". O texto é de quem
 * decide o que fazer, e não repete o que o cliente escreveu (ver o cabeçalho). …
 */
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

/**
 * O aviso de cada pedido quando quem o percebeu foi a REGRA DE HOJE sobre a
 * transcrição de um áudio (#2233) — o mesmo kind, e por isso o mesmo índice …
 */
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

/** O que a regra de hoje já pegou nesta mensagem. Quem chama roda a regra. */
export type RegraPegou = Readonly<Record<IdDoPedido, boolean>>;

/** O que o turno do agente olha antes de responder — lido por quem chama. */
export interface FatosDoTurno {
  /**
   * A organização delegou o atendimento a um sistema de fora
   * (`settings.ai_dispatch_mode = 'external'`, spec 14):
   */
  atendimentoExterno: boolean;
  /** O número da conversa tem quem a atenda, e não pausado: */
  sessaoTemQuemAtenda: boolean;
  /**
   * A elegibilidade do turno deixa a IA responder nesta conversa
   * (`decidirElegibilidade`, `lib/ai/elegibilidade/gate.ts`):
   */
  iaPodeResponder: boolean;
  /** O contato já foi bloqueado — pelo STOP do próprio cliente, o único caminho do bloqueio no produto. */
  contatoBloqueado: boolean;
  /**
   * O contato foi passado a uma pessoa, ou QUALQUER conversa dele está com o
   * robô calado (`isLeadInHandoff`):
   */
  contatoComUmaPessoa: boolean;
  /** Conversa de grupo: o agente nunca atende grupo. */
  grupo: boolean;
}

/** Só onde o turno do agente rodaria o Jev é perguntado — ver o cabeçalho. */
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

/**
 * A cascata: só a tarefa que roda, e só onde a regra de hoje disse não. Lista
 * vazia = nenhuma chamada.
 */
export function pedidosAPerguntar(config: ConfigDoJev, regraPegou: RegraPegou): PedidoAPerguntar[] {
  return TAREFAS_DOS_PEDIDOS.flatMap((tarefa) => {
    const estado = estadoEfetivoDaTarefa(config, tarefa);
    return estado === "desligada" || regraPegou[tarefa.id] ? [] : [{ id: tarefa.id, estado, pergunta: PERGUNTAS[tarefa.id] }];
  });
}

/** "sim" quando o Jev passa do corte DAQUELE pedido. */
export function rotuloDoPedido(id: IdDoPedido, noul: number): "sim" | "nao" {
  return noul >= CORTE_DO_PEDIDO[id] ? "sim" : "nao";
}

/** A probabilidade de "sim", ou `null` quando a resposta não é uma. */
function probabilidadeDoSim(resposta: Resposta | undefined): number | null {
  if (resposta?.tipo !== "noul") return null;
  return Number.isFinite(resposta.noul) && resposta.noul >= 0 && resposta.noul <= 1 ? resposta.noul : null;
}

export interface EntradaDosPedidos {
  organizationId: string;
  conversationId: string;
  messageId: string;
  contactId: string | null;
  /** O agente que atende — a linha de custo vai para a conta dele em Uso de IA. */
  agentId: string | null;
  /** O que o cliente digitou. Só isso sai, e passado pelo `scrubMessage`. */
  mensagem: string;
  /** O idioma da organização — o do aviso na Central. */
  idioma: Idioma;
  config: ConfigDoJev;
  regraPegou: RegraPegou;
  turno: FatosDoTurno;
}

export interface PedidoRespondido {
  id: IdDoPedido;
  estado: EstadoQuePergunta;
  /** A probabilidade de "é um pedido", de 0 a 1. */
  noul: number;
  rotulo: "sim" | "nao";
}

/** O que uma mensagem rendeu — a entrada de `avisarAEquipe`. */
export interface PedidosObservados {
  entrada: EntradaDosPedidos;
  /** Vazio quando nada foi perguntado ou ele não respondeu. */
  respondidos: PedidoRespondido[];
  /**
   * A observação desta mensagem foi gravada AGORA. Falso no retry do dreno
   * sobre a mesma mensagem (23505):
   */
  nova: boolean;
}

/**
 * Pergunta e grava. O aviso de "Avisar a equipe" é o passo seguinte
 * (`avisarAEquipe`), que quem chama dá depois de saber o que o clima da mesma …
 */
export async function observarPedidos(
  admin: Admin,
  e: EntradaDosPedidos,
  deps: DependenciasDoPonto = {},
): Promise<PedidosObservados> {
  const nada: PedidosObservados = { entrada: e, respondidos: [], nova: false };
  // Contato pessoal (spec 21, caminho 7 — belt): com a etapa 6 o turno não
  // roda e o Jev do turno nem é perguntado;
  if (e.contactId) {
    try {
      const { data } = await admin
        .from("contacts")
        .select("is_personal")
        .eq("organization_id", e.organizationId)
        .eq("id", e.contactId)
        .maybeSingle();
      if ((data as { is_personal?: boolean } | null)?.is_personal === true) return nada;
    } catch {
      // Sem a leitura não há veredito: segue o caminho de sempre, que decide
      // pelo turno — hoje, pessoal não tem turno (etapa 6).
    }
  }
  try {
    if (e.mensagem.trim() === "" || !turnoRodaria(e.turno)) return nada;
    const aPerguntar = pedidosAPerguntar(e.config, e.regraPegou);
    if (aPerguntar.length === 0) return nada;

    const alvo = { organizationId: e.organizationId, tarefa: PEDIDOS_DO_CLIENTE.purpose };
    if (!podeTentar(alvo)) return nada;

    const perguntas: { [id in IdDoPedido]?: Pergunta } = {};
    for (const p of aPerguntar) perguntas[p.id] = p.pergunta;
    const r = await decidirNoPonto(
      { organizationId: e.organizationId, estado: scrubMessage(e.mensagem), perguntas },
      deps,
    );
    if (!r.ok) {
      registrarFalha(alvo, r.motivo, Date.now(), r.retryAfterMs);
      if (r.motivo !== "sem_credencial") {
        logger.warn("Jev não respondeu sobre os pedidos do cliente; nada muda no atendimento", {
          organization_id: e.organizationId,
          motivo: r.motivo,
        });
      }
      if (r.exigeAcao) await gravarFalhaQuePedeAcao(admin, e, r);
      return nada;
    }

    const respondidos = aPerguntar.flatMap(({ id, estado }) => {
      const noul = probabilidadeDoSim(r.respostas[id]);
      return noul === null ? [] : [{ id, estado, noul, rotulo: rotuloDoPedido(id, noul) }];
    });
    if (respondidos.length < aPerguntar.length) {
      registrarFalha(alvo, "resposta_ilegivel", Date.now());
      logger.warn("Jev respondeu a um pedido do cliente fora de uma probabilidade", {
        organization_id: e.organizationId,
      });
    } else {
      registrarSucesso(alvo);
    }
    const nova = await gravar(admin, e, respondidos, r);
    return { entrada: e, respondidos, nova };
  } catch (erro) {
    logger.warn("Jev não pôde ser perguntado sobre os pedidos do cliente", {
      organization_id: e.organizationId,
      erro: erro instanceof Error ? erro.name : typeof erro,
    });
    return nada;
  }
}

/**
 * Uma linha por pergunta em `jev_observacoes` (sem texto) e uma por chamada em
 * `llm_calls` (o custo, em Execuções).
 */
async function gravar(
  admin: Admin,
  e: EntradaDosPedidos,
  respondidos: readonly PedidoRespondido[],
  r: { modelo: string; latenciaMs: number; uso: { tokensDeEntrada: number; tokensDeSaida: number } },
): Promise<boolean> {
  let nova = false;
  if (respondidos.length > 0) {
    const { error } = await admin.from("jev_observacoes").insert(
      respondidos.map((p) => ({
        organization_id: e.organizationId,
        tarefa: p.id,
        estado: p.estado,
        conversation_id: e.conversationId,
        message_id: e.messageId,
        rotulo_jev: p.rotulo,
        probabilidade_jev: p.noul,
        rotulo_atual: A_REGRA_DISSE_NAO,
        modelo: r.modelo,
        latencia_ms: r.latenciaMs,
      })),
    );
    // 23505: o retry do dreno perguntou de novo sobre a MESMA mensagem. A
    // primeira resposta fica;
    nova = error === null || error.code !== "23505";
    if (error && error.code !== "23505") {
      logger.warn("resposta do Jev sobre os pedidos do cliente não foi gravada", {
        organization_id: e.organizationId,
        erro: error.message.slice(0, 200),
      });
    }
  }
  const { error: custoErr } = await admin.from("llm_calls").insert({
    organization_id: e.organizationId,
    contact_id: e.contactId,
    agent_id: e.agentId,
    purpose: PEDIDOS_DO_CLIENTE.purpose,
    provider: "typesafe",
    model: `typesafe/${r.modelo}`,
    input_tokens: r.uso.tokensDeEntrada,
    output_tokens: r.uso.tokensDeSaida,
    // Fracionário: a centavo por chamada, o Jev custaria ~600x o preço real.
    // Versão sem preço na tabela sai `null`, nunca o preço de outra.
    cost_cents: costCents(r.modelo, {
      inputTokens: r.uso.tokensDeEntrada,
      outputTokens: r.uso.tokensDeSaida,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    }),
    latency_ms: r.latenciaMs,
    status: "ok",
    // Observando, a resposta dele só fica registrada. Avisando a equipe, é ela
    // que decide se o aviso abre — o atendimento segue com a regra de hoje.
    origem_da_escolha: respondidos.some((p) => p.estado === "decidindo") ? "jev" : "jev_observacao",
  });
  if (custoErr) {
    logger.warn("custo do Jev nos pedidos do cliente não foi gravado", {
      organization_id: e.organizationId,
      erro: custoErr.message.slice(0, 200),
    });
  }
  return nova;
}

/** O que o clima da MESMA mensagem fez, dito por quem mediu (o worker). */
export interface OClimaDaMensagem {
  /** Emitiu o alerta que passa a conversa a uma pessoa (`ai.sentiment_alert`). */
  chamouUmaPessoa: boolean;
}

/**
 * A conversa no momento do aviso, lida por quem chama logo antes de ele abrir
 * (`aConversaAgora`, na cola do worker:
 */
export interface AConversaAgora {
  /** Fora dos estados abertos: os dois avisos nasceriam já atendidos. */
  encerrada: boolean;
  /**
   * Uma pessoa ficou com ela, foi passada a uma pessoa depois da mensagem, ou o
   * robô está calado: o de falar com uma pessoa nasceria já atendido.
   */
  comUmaPessoa: boolean;
}

/**
 * "Avisar a equipe": cada pedido percebido (passou do corte) numa tarefa em
 * `decidindo` abre UM aviso na Central por conversa e pedido. Nunca lança.
 */
export async function avisarAEquipe(
  admin: Admin,
  o: PedidosObservados,
  clima: OClimaDaMensagem,
  lerAConversa: () => Promise<AConversaAgora | null>,
): Promise<void> {
  if (!o.nova) return;
  const e = o.entrada;
  const aAvisar = o.respondidos.filter(
    (p) => p.estado === "decidindo" && p.rotulo === "sim" && !(p.id === "humano" && clima.chamouUmaPessoa),
  );
  if (aAvisar.length === 0) return;
  // `null`: não deu para ler, e o aviso abre (é informação; ver `aConversaAgora`).
  const conversa = await lerAConversa().catch(() => null);
  for (const p of aAvisar) {
    if (conversa?.encerrada === true) continue;
    if (p.id === "humano" && conversa?.comUmaPessoa === true) continue;
    await gravarAvisoNaCentral(admin, e, AVISOS_DOS_PEDIDOS[p.id]);
  }
}

/** O aviso que a REGRA DE HOJE abriu sobre a transcrição de um áudio (#2233). */
export async function avisarPelaRegra(
  admin: Admin,
  e: { organizationId: string; conversationId: string; idioma: Idioma },
  ids: readonly IdDoPedido[],
  lerAConversa: () => Promise<AConversaAgora | null>,
): Promise<void> {
  if (ids.length === 0) return;
  const conversa = await lerAConversa().catch(() => null);
  for (const id of ids) {
    if (conversa?.encerrada === true) continue;
    if (id === "humano" && conversa?.comUmaPessoa === true) continue;
    await gravarAvisoNaCentral(admin, e, AVISOS_DA_REGRA[id]);
  }
}

/**
 * UM insert na Central por aviso, ou o reabre quando o índice único da 0500 já
 * o tem (23505) — o mesmo caminho dos dois abridores, porque a regra do banco …
 */
async function gravarAvisoNaCentral(
  admin: Admin,
  e: { organizationId: string; conversationId: string; idioma: Idioma },
  aviso: { kind: InboxKind; titulo: string; corpo: string },
): Promise<void> {
  const texto = { title: traduzir(aviso.titulo, e.idioma), body: traduzir(aviso.corpo, e.idioma) };
  try {
    const { error } = await admin.from("agent_inbox_items").insert({
      organization_id: e.organizationId,
      kind: aviso.kind,
      severity: "warn",
      ...texto,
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
    const { error: erroAoReabrir } = await admin
      .from("agent_inbox_items")
      .update({ status: "open", resolved_at: null, created_at: new Date().toISOString(), ...texto })
      .eq("organization_id", e.organizationId)
      .eq("kind", aviso.kind)
      .eq("ref_kind", "conversation")
      .eq("ref_id", e.conversationId);
    if (erroAoReabrir) {
      logger.warn("aviso do pedido do cliente na Central não foi reaberto", {
        organization_id: e.organizationId,
        erro: erroAoReabrir.message.slice(0, 200),
      });
    }
  } catch (erro) {
    logger.warn("aviso do pedido do cliente na Central falhou", {
      organization_id: e.organizationId,
      erro: erro instanceof Error ? erro.name : typeof erro,
    });
  }
}

/**
 * A falha que pede ação (chave recusada, sem crédito, pergunta recusada) vira
 * linha de erro em Execuções — é dela que o cartão tira a "Última falha", com o …
 */
async function gravarFalhaQuePedeAcao(admin: Admin, e: EntradaDosPedidos, falha: FalhaDaDecisao): Promise<void> {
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
    latency_ms: falha.latenciaMs ?? null,
    status: "erro",
    error_code: codigoDoErroDoJev(falha.motivo),
    http_status: falha.status,
    origem_da_escolha: "jev_observacao",
  });
  if (error) {
    logger.warn("falha do Jev nos pedidos do cliente não foi gravada", {
      organization_id: e.organizationId,
      erro: error.message.slice(0, 200),
    });
  }
}
