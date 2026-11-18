/**
 * Handlers das capacidades de ESCALAÇÃO — o ciclo agente ↔ pessoa.
 *
 * Fachada fina (Decisão 4 do briefing IA 360): toda regra de negócio já existe e é
 * chamada daqui —
 *   - roster + elegibilidade → `lib/escalacao/atendentes.ts` (mesma função da rota
 *     `/api/v1/attendants/availability`, mesmo predicado do worker de roteamento);
 *   - leitura de chamados   → `lib/escalacao/chamados.ts` (mesma função das rotas
 *     `/api/v1/ai/cases`);
 *   - transições de chamado → `lib/agent-engine/agent/human-cases.ts` (a máquina de
 *     estados, atômica, sobre `pg`);
 *   - devolver o atendimento → `lib/escalacao/retomada.ts` (mesma função da rota
 *     `/api/v1/conversations/[id]/reactivate-bot`).
 * Nenhum SQL novo mora aqui. Se a IA e a pessoa operassem por regras diferentes, o
 * sistema mentiria para uma das duas.
 *
 * `organization_id` SEMPRE do `ctx` (fonte confiável), NUNCA do input — service
 * role bypassa RLS.
 *
 * As transições de chamado rodam sobre `pg.Pool` porque é onde a máquina de
 * estados vive (UPDATE condicional + INSERT dos eventos no MESMO statement).
 * Reimplementá-las em PostgREST daria dois donos para a mesma regra e perderia a
 * atomicidade — o mesmo motivo pelo qual `POST /ai/cases/[id]/reply` usa o pool.
 */
import { z } from "zod";

import {
  encerrarChamadoPeloAgente,
  registrarNotaDoAgente,
  type DesfechoDoChamado,
} from "@/lib/agent-engine/agent/human-cases";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { audit } from "@/lib/audit";
import { carregarRosterDeAtendimento, podeAssumirAgora } from "@/lib/escalacao/atendentes";
import { lerChamado, listarChamados, type ConversasVisiveis } from "@/lib/escalacao/chamados";
import { lerContinuidadeHumana } from "@/lib/escalacao/continuidade";
import { devolverAtendimentoAoAgente } from "@/lib/escalacao/retomada";
import type { McpContext, McpToolDefinition } from "../types";
import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";

/** Payload de auditoria a partir do ator do ctx (mesma forma de governance.ts). */
function actorAudit(ctx: McpContext): {
  actorUserId: string | null;
  metadataActor: Record<string, unknown>;
} {
  const actor = ctx.actor;
  if (actor.type === "user") {
    return { actorUserId: actor.id, metadataActor: { actor_type: "user" } };
  }
  return { actorUserId: null, metadataActor: { actor_type: actor.type, actor_id: actor.id } };
}

// ---------------------------------------------------------------------------
// crm_list_available_attendants
// ---------------------------------------------------------------------------

const atendentesInputShape = {
  /** true = só quem pode receber AGORA; false = o roster inteiro, com o motivo. */
  only_available: z.boolean().default(true),
};

export const crmListAvailableAttendants: McpToolDefinition<typeof atendentesInputShape> = {
  name: "crm_list_available_attendants",
  description:
    "The org's agents with is_available, capacity, current_load and can_take_now (available ∧ with spare capacity ∧ within hours — the same predicate as the routing worker), plus `present` and `last_signal_at`: whether the person has the CRM screen open right now. Presence is ONLY information — who can receive is can_take_now. Use it BEFORE escalating: with zero eligible the conversation goes to the queue and may not be picked up. Each row brings `nome` (only the full_name, LGPD minimum) so the routing rule cites people and not UUIDs (issue #1539); no email or phone.",
  inputSchema: atendentesInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const agora = new Date();
    const roster = await carregarRosterDeAtendimento(ctx.supabase, ctx.organizationId, agora);
    // Nome de quem atende (issue #1539): para a IA escrever uma regra de
    // roteamento no prompt ela precisa de GENTE, não de UUID. O helper expõe
    // SÓ `full_name` (mínimo LGPD do `team/assignable`) — nunca e-mail,
    // telefone ou o `user_metadata` inteiro.
    const nomes = await nomesDosAtendentesCom(
      ctx.supabase,
      ctx.organizationId,
      roster.map((a) => a.userId),
    );
    const linhas = roster.map((a) => ({
      user_id: a.userId,
      nome: nomes.get(a.userId) ?? null,
      role: a.papel,
      is_available: a.disponivel,
      capacity: a.capacidade,
      current_load: a.cargaAtual,
      can_take_now: podeAssumirAgora(a, agora),
      // Leitor declarado (issue #996): a IA passa a saber se há alguém de fato
      // na frente da tela. `present: false` NÃO tira ninguém da lista nem
      // impede a passagem — quem decide isso é `can_take_now`. Serve para
      // escolher o prazo que o agente promete ao cliente e para dizer a verdade
      // quando prometer atendimento imediato for exagero.
      present: a.presente,
      last_signal_at: a.ultimoSinalEm,
    }));
    const elegiveis = linhas.filter((l) => l.can_take_now);
    const presentes = elegiveis.filter((l) => l.present).length;
    return {
      attendants: input.only_available ? elegiveis : linhas,
      // O total elegível vai SEMPRE, mesmo com only_available=false: é o número
      // que decide se escalar agora faz sentido, e deixá-lo implícito na
      // contagem do array faria o modelo errar quando a lista vem filtrada.
      available_count: elegiveis.length,
      // Quantos dos elegíveis têm sinal de presença agora. `present` nunca
      // reduz `available_count`; este campo é o que permite ao agente medir o
      // próprio exagero ao prometer "uma pessoa vai te atender".
      present_count: presentes,
      total_count: linhas.length,
      next_action:
        elegiveis.length === 0
          ? "Nobody can take over now. Tell the customer the real time frame instead of promising immediate service."
          : presentes === 0
            ? "There are eligible people, but nobody with the screen open right now: hand over the conversation if the time frame can be longer, and don't promise an immediate reply."
            : "There are people available with the screen open: you can hand over the conversation.",
    };
  },
};

// ---------------------------------------------------------------------------
// crm_list_human_cases
// ---------------------------------------------------------------------------

/**
 * O recorte dos casos humanos para quem pede: sem contato do turno, `"todas"`
 * (ver o comentário de `crm_list_human_cases`); com ele, só as conversas desse
 * contato — o caso é de uma conversa, e a conversa tem dono em
 * `conversations.contact_id`. Lista vazia é recorte válido: nenhum caso passa.
 */
async function casosVisiveisNoTurno(ctx: McpContext): Promise<ConversasVisiveis> {
  if (!ctx.contatoDoTurno) return "todas";
  const { data, error } = await ctx.supabase
    .from("conversations")
    .select("id")
    .eq("organization_id", ctx.organizationId)
    .eq("contact_id", ctx.contatoDoTurno);
  if (error) throw new Error(`casos_do_turno_falhou: ${error.message}`);
  return (data ?? []).map((c) => (c as { id: string }).id);
}

const listaChamadosInputShape = {
  state: z.enum(["abertos", "fechados"]).default("abertos"),
  limit: z.number().int().min(1).max(50).default(20),
};

export const crmListHumanCases: McpToolDefinition<typeof listaChamadosInputShape> = {
  name: "crm_list_human_cases",
  description:
    "The org's human cases by status. 'abertos' = awaiting_human|awaiting_lead; 'fechados' = resolved|escalated|cancelled. Returns title, blocker, status, conversation_id and the contact's name. open_count is always the total of open ones, regardless of the filter. In a support conversation, only the cases of this conversation's contact (open_count too).",
  inputSchema: listaChamadosInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const { chamados, abertos } = await listarChamados(ctx.supabase, ctx.organizationId, {
      estado: input.state,
      limite: input.limit,
      // `"todas"`, e não o recorte por atendente que a TELA aplica: `ctx.supabase`
      // é admin por contrato (o agente não é um usuário com sessão, e a org vem
      // do `ctx`, nunca do input). Recortar aqui faria o agente de IA enxergar
      // MENOS casos do que enxerga hoje — ele abriu esses casos e é quem
      // acompanha a fila inteira. A divergência com a tela é deliberada e está
      // declarada no tipo (`ConversasVisiveis`), não escondida num default.
      // DURANTE UM TURNO, o recorte é o do contato da conversa — lista e
      // `open_count` pelo mesmo recorte, como `listarChamados` já garante.
      visiveisPara: await casosVisiveisNoTurno(ctx),
    });
    return { cases: chamados, open_count: abertos };
  },
};

// ---------------------------------------------------------------------------
// crm_get_human_case
// ---------------------------------------------------------------------------

const chamadoInputShape = {
  case_id: z.string().uuid(),
};

export const crmGetHumanCase: McpToolDefinition<typeof chamadoInputShape> = {
  name: "crm_get_human_case",
  description:
    "Details of a human case + full timeline (events with actor_kind, human_action and the written text). Includes `human_continuity`: the ready summary of what the person decided in this conversation — use it to resume without asking again for what was already agreed. In a support conversation, it only opens cases of this conversation's contact.",
  inputSchema: chamadoInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    // `"todas"` pela mesma razão de `crm_list_human_cases`: cliente admin por
    // contrato, e um caso que o agente abriu não pode sumir para ele porque a
    // conversa não está atribuída a ninguém. DURANTE UM TURNO, o recorte é o
    // do contato da conversa, e `null` (não existe, outra organização, outro
    // cliente) vira UMA recusa só — um uuid não vira oráculo de existência.
    const chamado = await lerChamado(ctx.supabase, ctx.organizationId, input.case_id, {
      visiveisPara: await casosVisiveisNoTurno(ctx),
    });
    if (!chamado && ctx.contatoDoTurno) {
      return {
        permitido: false,
        motivo: "fora_da_conversa",
        mensagem:
          "this conversation is with another person — a case that isn't this customer's isn't yours to see; carry on the conversation with whoever is talking.",
      };
    }
    if (!chamado) throw new Error("case_not_found");

    const continuidade = await lerContinuidadeHumana(
      ctx.supabase,
      ctx.organizationId,
      chamado.conversation_id,
    );
    return {
      ...chamado,
      human_continuity: {
        had_human_attendance: continuidade.houveAtendimentoHumano,
        summary: continuidade.resumo,
        pending_with_customer: continuidade.pendenciaComOCliente,
        decisions: continuidade.decisoes,
      },
    };
  },
};

// ---------------------------------------------------------------------------
// crm_add_case_note
// ---------------------------------------------------------------------------

const notaInputShape = {
  case_id: z.string().uuid(),
  note: z.string().trim().min(1).max(4000),
};

export const crmAddCaseNote: McpToolDefinition<typeof notaInputShape> = {
  name: "crm_add_case_note",
  description:
    "Records in the OPEN case what happened after it was opened (kind='agent_noted', actor_kind='agent'). Refuses a case already closed or from another org. Write the new FACT, not a repeat of the blocker — whoever reads it is the next agent.",
  inputSchema: notaInputShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const registrado = await registrarNotaDoAgente(
      getRequestPool(),
      ctx.organizationId,
      input.case_id,
      input.note,
    );
    if (!registrado) throw new Error("case_not_open");

    const a = actorAudit(ctx);
    await audit({
      action: "ai.case_noted_by_agent",
      actorUserId: a.actorUserId,
      actorApiTokenId: ctx.apiTokenId,
      organizationId: ctx.organizationId,
      resourceType: "agent_case",
      resourceId: input.case_id,
      requestId: ctx.requestId,
      metadata: { ...a.metadataActor, via: "mcp" },
    });

    return {
      case_id: input.case_id,
      recorded: true,
      next_action: "Record saved in the ticket; the next agent will read this.",
    };
  },
};

// ---------------------------------------------------------------------------
// crm_close_human_case
// ---------------------------------------------------------------------------

const encerrarInputShape = {
  case_id: z.string().uuid(),
  /** 'resolvido' = o bloqueio foi superado; 'sem_necessidade' = deixou de fazer sentido. */
  outcome: z.enum(["resolvido", "sem_necessidade"]),
  note: z.string().trim().min(1).max(4000),
};

export const crmCloseHumanCase: McpToolDefinition<typeof encerrarInputShape> = {
  name: "crm_close_human_case",
  description:
    "Closes an OPEN case with the recorded outcome: 'resolvido' (status resolved) or 'sem_necessidade' (status cancelled). Saves actor_kind='agent' — it never poses as a person's decision. Refuses a case already closed. There's no reopening through this capability.",
  inputSchema: encerrarInputShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const encerrado = await encerrarChamadoPeloAgente(
      getRequestPool(),
      ctx.organizationId,
      input.case_id,
      { desfecho: input.outcome as DesfechoDoChamado, nota: input.note },
    );
    if (!encerrado) throw new Error("case_not_open");

    const a = actorAudit(ctx);
    await audit({
      action: "ai.case_closed_by_agent",
      actorUserId: a.actorUserId,
      actorApiTokenId: ctx.apiTokenId,
      organizationId: ctx.organizationId,
      resourceType: "agent_case",
      resourceId: input.case_id,
      requestId: ctx.requestId,
      metadata: { ...a.metadataActor, outcome: input.outcome, via: "mcp" },
    });

    return {
      case_id: input.case_id,
      closed: true,
      outcome: input.outcome,
      status: input.outcome === "resolvido" ? "resolved" : "cancelled",
    };
  },
};

// ---------------------------------------------------------------------------
// crm_resume_ai_attendance
// ---------------------------------------------------------------------------

const retomarInputShape = {
  conversation_id: z.string().uuid(),
};

export const crmResumeAiAttendance: McpToolDefinition<typeof retomarInputShape> = {
  name: "crm_resume_ai_attendance",
  description:
    "Returns the conversation to the agent: releases the human owner, clears contacts.force_human and bot_silenced_until, and saves in the lead's checkpoint what the person decided — the next turn opens already knowing it. Returns `human_continuity` with the summary. Idempotent. ONLY a person can call it: an AI agent gets `resume_requires_person`. Errors: conversation_not_found, assignment_conflict.",
  inputSchema: retomarInputShape,
  category: "write",
  /**
   * `agent`, e a regra dura mora no handler, NÃO no papel.
   *
   * A tentação era exigir `manager` para impedir o agente de desfazer a própria
   * passagem. Medido: `lib/ai/runtime/agent.ts` grava `role: "agent"` fixo (3
   * pontos), `mcp_token.ts` mint a `"role:agent"` sem parâmetro para variar, e
   * `ensureRole` compara por `ROLE_RANK` — então `manager` aqui não seria uma
   * regra, seria uma capacidade INALCANÇÁVEL por qualquer agente publicado,
   * devolvendo `Role 'agent' insufficient` ao modelo. Regra que só funciona por
   * acidente de ranking é regra que ninguém consegue ler nem testar.
   */
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    // REGRA DURA 2, dita em voz alta: quem devolve o atendimento é uma PESSOA.
    // O cliente pediu para falar com gente; o agente desfazer a própria passagem
    // seria devolvê-lo à automação contra o que ele pediu.
    if (ctx.actor.type === "ai_agent") {
      throw new Error(
        "resume_requires_person: returning the conversation is a person's decision. You don't undo your own handoff — use crm_get_human_case to read what was decided.",
      );
    }

    const resultado = await devolverAtendimentoAoAgente(
      {
        supabase: ctx.supabase,
        organizationId: ctx.organizationId,
        actor: ctx.actor,
        requestId: ctx.requestId,
        apiTokenId: ctx.apiTokenId,
      },
      { conversationId: input.conversation_id },
    );
    if (!resultado.ok) throw new Error(resultado.erro);

    return {
      conversation_id: resultado.conversationId,
      resumed: true,
      already_with_agent: resultado.jaEstavaComOAgente,
      human_continuity: {
        had_human_attendance: resultado.continuidade.houveAtendimentoHumano,
        summary: resultado.continuidade.resumo,
        pending_with_customer: resultado.continuidade.pendenciaComOCliente,
        decisions: resultado.continuidade.decisoes,
        notes: resultado.continuidade.notas,
      },
      next_action: resultado.continuidade.houveAtendimentoHumano
        ? "Resume by citing what the person agreed with the customer — the summary is already in the next turn's context."
        : "Conversation returned; there was no human record in this conversation.",
    };
  },
};
