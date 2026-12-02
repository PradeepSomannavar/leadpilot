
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



const attendantsInputShape = {

  only_available: z.boolean().default(true),
};

export const crmListAvailableAttendants: McpToolDefinition<typeof attendantsInputShape> = {
  name: "crm_list_available_attendants",
  description:
    "The org's agents with is_available, capacity, current_load and can_take_now (available ∧ with spare capacity ∧ within hours — the same predicate as the routing worker), plus `present` and `last_signal_at`: whether the person has the CRM screen open right now. Presence is ONLY information — who can receive is can_take_now. Use it BEFORE escalating: with zero eligible the conversation goes to the queue and may not be picked up. Each row brings `nome` (only the full_name, LGPD minimum) so the routing rule cites people and not UUIDs (issue #1539); no email or phone.",
  inputSchema: attendantsInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const now = new Date();
    const roster = await carregarRosterDeAtendimento(ctx.supabase, ctx.organizationId, now);


    const names = await nomesDosAtendentesCom(
      ctx.supabase,
      ctx.organizationId,
      roster.map((a) => a.userId),
    );
    const rows = roster.map((a) => ({
      user_id: a.userId,
      nome: names.get(a.userId) ?? null,
      role: a.papel,
      is_available: a.disponivel,
      capacity: a.capacidade,
      current_load: a.cargaAtual,
      can_take_now: podeAssumirAgora(a, now),


      present: a.presente,
      last_signal_at: a.ultimoSinalEm,
    }));
    const eligible = rows.filter((l) => l.can_take_now);
    const present = eligible.filter((l) => l.present).length;
    return {
      attendants: input.only_available ? eligible : rows,

      available_count: eligible.length,
      // Quantos dos elegíveis têm sinal de presença agora. `present` nunca
      // reduz `available_count`;
      present_count: present,
      total_count: rows.length,
      next_action:
        eligible.length === 0
          ? "Nobody can take over now. Tell the customer the real time frame instead of promising immediate service."
          : present === 0
            ? "There are eligible people, but nobody with the screen open right now: hand over the conversation if the time frame can be longer, and don't promise an immediate reply."
            : "There are people available with the screen open: you can hand over the conversation.",
    };
  },
};




async function casesVisibleInShift(ctx: McpContext): Promise<ConversasVisiveis> {
  if (!ctx.contatoDoTurno) return "todas";
  const { data, error } = await ctx.supabase
    .from("conversations")
    .select("id")
    .eq("organization_id", ctx.organizationId)
    .eq("contact_id", ctx.contatoDoTurno);
  if (error) throw new Error(`casos_do_turno_falhou: ${error.message}`);
  return (data ?? []).map((c) => (c as { id: string }).id);
}

const listTicketsInputShape = {
  state: z.enum(["abertos", "fechados"]).default("abertos"),
  limit: z.number().int().min(1).max(50).default(20),
};

export const crmListHumanCases: McpToolDefinition<typeof listTicketsInputShape> = {
  name: "crm_list_human_cases",
  description:
    "The org's human cases by status. 'abertos' = awaiting_human|awaiting_lead; 'fechados' = resolved|escalated|cancelled. Returns title, blocker, status, conversation_id and the contact's name. open_count is always the total of open ones, regardless of the filter. In a support conversation, only the cases of this conversation's contact (open_count too).",
  inputSchema: listTicketsInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const { chamados: tickets, abertos: open } = await listarChamados(ctx.supabase, ctx.organizationId, {
      estado: input.state,
      limite: input.limit,


      visiveisPara: await casesVisibleInShift(ctx),
    });
    return { cases: tickets, open_count: open };
  },
};



const ticketInputShape = {
  case_id: z.string().uuid(),
};

export const crmGetHumanCase: McpToolDefinition<typeof ticketInputShape> = {
  name: "crm_get_human_case",
  description:
    "Details of a human case + full timeline (events with actor_kind, human_action and the written text). Includes `human_continuity`: the ready summary of what the person decided in this conversation — use it to resume without asking again for what was already agreed. In a support conversation, it only opens cases of this conversation's contact.",
  inputSchema: ticketInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {


    const ticket = await lerChamado(ctx.supabase, ctx.organizationId, input.case_id, {
      visiveisPara: await casesVisibleInShift(ctx),
    });
    if (!ticket && ctx.contatoDoTurno) {
      return {
        permitido: false,
        motivo: "fora_da_conversa",
        mensagem:
          "this conversation is with another person — a case that isn't this customer's isn't yours to see; carry on the conversation with whoever is talking.",
      };
    }
    if (!ticket) throw new Error("case_not_found");

    const continuity = await lerContinuidadeHumana(
      ctx.supabase,
      ctx.organizationId,
      ticket.conversation_id,
    );
    return {
      ...ticket,
      human_continuity: {
        had_human_attendance: continuity.houveAtendimentoHumano,
        summary: continuity.resumo,
        pending_with_customer: continuity.pendenciaComOCliente,
        decisions: continuity.decisoes,
      },
    };
  },
};



const noteInputShape = {
  case_id: z.string().uuid(),
  note: z.string().trim().min(1).max(4000),
};

export const crmAddCaseNote: McpToolDefinition<typeof noteInputShape> = {
  name: "crm_add_case_note",
  description:
    "Records in the OPEN case what happened after it was opened (kind='agent_noted', actor_kind='agent'). Refuses a case already closed or from another org. Write the new FACT, not a repeat of the blocker — whoever reads it is the next agent.",
  inputSchema: noteInputShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const registered = await registrarNotaDoAgente(
      getRequestPool(),
      ctx.organizationId,
      input.case_id,
      input.note,
    );
    if (!registered) throw new Error("case_not_open");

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



const closeInputShape = {
  case_id: z.string().uuid(),

  outcome: z.enum(["resolvido", "sem_necessidade"]),
  note: z.string().trim().min(1).max(4000),
};

export const crmCloseHumanCase: McpToolDefinition<typeof closeInputShape> = {
  name: "crm_close_human_case",
  description:
    "Closes an OPEN case with the recorded outcome: 'resolvido' (status resolved) or 'sem_necessidade' (status cancelled). Saves actor_kind='agent' — it never poses as a person's decision. Refuses a case already closed. There's no reopening through this capability.",
  inputSchema: closeInputShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const closed = await encerrarChamadoPeloAgente(
      getRequestPool(),
      ctx.organizationId,
      input.case_id,
      { desfecho: input.outcome as DesfechoDoChamado, nota: input.note },
    );
    if (!closed) throw new Error("case_not_open");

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



const resumeInputShape = {
  conversation_id: z.string().uuid(),
};

export const crmResumeAiAttendance: McpToolDefinition<typeof resumeInputShape> = {
  name: "crm_resume_ai_attendance",
  description:
    "Returns the conversation to the agent: releases the human owner, clears contacts.force_human and bot_silenced_until, and saves in the lead's checkpoint what the person decided — the next turn opens already knowing it. Returns `human_continuity` with the summary. Idempotent. ONLY a person can call it: an AI agent gets `resume_requires_person`. Errors: conversation_not_found, assignment_conflict.",
  inputSchema: resumeInputShape,
  category: "write",

  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {


    if (ctx.actor.type === "ai_agent") {
      throw new Error(
        "resume_requires_person: returning the conversation is a person's decision. You don't undo your own handoff — use crm_get_human_case to read what was decided.",
      );
    }

    const result = await devolverAtendimentoAoAgente(
      {
        supabase: ctx.supabase,
        organizationId: ctx.organizationId,
        actor: ctx.actor,
        requestId: ctx.requestId,
        apiTokenId: ctx.apiTokenId,
      },
      { conversationId: input.conversation_id },
    );
    if (!result.ok) throw new Error(result.erro);

    return {
      conversation_id: result.conversationId,
      resumed: true,
      already_with_agent: result.jaEstavaComOAgente,
      human_continuity: {
        had_human_attendance: result.continuidade.houveAtendimentoHumano,
        summary: result.continuidade.resumo,
        pending_with_customer: result.continuidade.pendenciaComOCliente,
        decisions: result.continuidade.decisoes,
        notes: result.continuidade.notas,
      },
      next_action: result.continuidade.houveAtendimentoHumano
        ? "Resume by citing what the person agreed with the customer — the summary is already in the next turn's context."
        : "Conversation returned; there was no human record in this conversation.",
    };
  },
};
