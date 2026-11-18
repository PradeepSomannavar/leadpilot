/**
 * As MÃOS que impedem uma demanda de morrer (IA 360 · wave 2).
 *
 * Seis capacidades sobre o mesmo eixo: marcar o próximo passo (agendar, cancelar
 * e listar retorno), enxergar quem esfriou (radar), propor a retomada e registrar
 * o desfecho. É o pacote `reter` do catálogo — o invariante 4 da doutrina
 * (`docs/doctrine/sistema-vivo.md`) executável pelo agente que o dono configura.
 *
 * ⚠️ FACHADA FINA (Decisão 4 do briefing). Nenhuma regra de negócio nasce aqui:
 *   - o retorno é de `lib/followup/retorno.ts` + `retorno-crm.ts`, a MESMA regra
 *     que o motor do agente executa sobre `pg.Pool`;
 *   - o radar é de `lib/leads/radar-de-risco.ts`, extraído da rota que a tela usa;
 *   - o encerramento é de `lib/leads/encerramento.ts`, extraído das rotas de
 *     ganho/perda;
 *   - a proposta de reativação é de `lib/leads/reactivation.ts`, a mesma que o
 *     observador de risco cria.
 * Reimplementar qualquer uma faria a IA e o humano operarem por regras
 * diferentes, e o sistema mentiria para um dos dois.
 *
 * ⚠️ PAPEL: as leituras e o encerramento pedem `agent`; AGENDAR e CANCELAR
 * retorno pedem `ai_operator`. A distinção não é estética.
 *
 * As rotas equivalentes (`ai/followups/enrollments` POST e `.../[id]/cancel`
 * POST) exigem `manager`: um ATENDENTE humano não mexe na régua de retorno pela
 * tela. Deixar essas duas em `agent` daria à IA um poder que o produto não dá a
 * uma pessoa do mesmo papel — divergência na direção perigosa. Fechá-las em
 * `manager` tiraria do agente o que ele existe para fazer, e o invariante 4 da
 * doutrina (nenhuma demanda sem próximo passo) voltaria a ser incumprível.
 *
 * `ai_operator` resolve os dois: senta entre `agent` e `manager`, existe SÓ no
 * escopo do token efêmero e NUNCA em `user_organizations`. O agente alcança; um
 * atendente humano não; um gerente continua alcançando pela rota. A tenancy
 * segue vindo de `ctx.organizationId`, nunca do input.
 *
 * ⚠️ RECUSA DE NEGÓCIO NÃO É EXCEÇÃO. "Já existe um retorno vivo" e "esta
 * oportunidade não existe" são RESPOSTAS: o modelo precisa aprender e seguir, não
 * receber um erro que o faz tentar de novo igual. Só falha de infraestrutura sobe
 * como exceção (o wrapper do runtime a devolve como `{ error }` e o audit marca
 * a chamada como malsucedida).
 */
import { z } from "zod";

import { audit } from "@/lib/audit";
import {
  agendaRetornoNoCrm,
  cancelaRetornoNoCrm,
  listaRetornosNoCrm,
} from "@/lib/followup/retorno-crm";
import { duracaoLegivel } from "@/lib/followup/retorno";
import { ApiError } from "@/lib/api/types";
import { encerraDemanda } from "@/lib/leads/encerramento";
import { carregaRadarDeRisco } from "@/lib/leads/radar-de-risco";
import { contatoDoNegocio } from "@/lib/operacao/modelos-de-mensagem";
import { propoeReativacao } from "@/lib/leads/reactivation";
import { resolveStageWindow } from "@/lib/leads/risk-radar";
import type { McpContext, McpToolDefinition } from "../types";

/** Payload de auditoria a partir do ator do ctx (user humano ou agente). */
function actorAudit(ctx: McpContext): {
  actorUserId: string | null;
  metadataActor: Record<string, unknown>;
} {
  if (ctx.actor.type === "user") {
    return { actorUserId: ctx.actor.id, metadataActor: { actor_type: "user" } };
  }
  return {
    actorUserId: null,
    metadataActor: { actor_type: ctx.actor.type, actor_id: ctx.actor.id },
  };
}

/** Texto de ENSINO para os alvos que não existem — o modelo corrige e segue. */
const ENSINO_DE_ALVO: Record<string, string> = {
  negocio_nao_encontrado:
    "there's no opportunity with that identifier in this organization — check with the list-opportunities capability before trying again.",
  negocio_sem_contato:
    "this opportunity has no linked customer, so there's nobody to talk to again. Link a customer before scheduling a follow-up.",
  cliente_nao_encontrado:
    "provide the opportunity's identifier (lead_id) or the customer's (contact_id) — one of the two is required and must exist in this organization.",
};

// ---------------------------------------------------------------------------
// crm_schedule_followup
// ---------------------------------------------------------------------------

const agendarShape = {
  /** Preferido: o alvo é exato e a timeline nunca cai no negócio errado. */
  lead_id: z.string().uuid().optional(),
  contact_id: z.string().uuid().optional(),
  /** Instante ABSOLUTO (ISO 8601). Use quando você souber a data exata. */
  promised_at: z.string().min(1).max(64).optional(),
  /**
   * ⚠️ O CAMINHO QUE NÃO DEPENDE DE O AGENTE SABER QUE DIA É HOJE.
   *
   * Medido em turnos com modelo real: pedido "retornar daqui a três dias", um
   * modelo mandou `2023-10-13` (a data do próprio treino) e outro se RECUSOU a
   * inventar — "qual data e horário exatos devo usar?" — e o retorno não foi
   * marcado em nenhum dos dois. O runtime nunca diz ao agente que instante é
   * agora, e a capacidade exigia justamente isso.
   *
   * Com o prazo relativo, a conversão para absoluto acontece AQUI, no instante da
   * chamada, com o relógio do servidor. A doutrina da data absoluta continua
   * valendo onde ela importa: o que fica GRAVADO é o instante, não "amanhã" —
   * a promessa é lida dias depois e "amanhã" não significaria nada.
   */
  in_hours: z.number().positive().max(4_320).optional(),
  reason: z.string().min(1).max(500),
  promise: z.string().min(1).max(1_000),
  context: z.string().max(4_000).optional(),
};

export const crmScheduleFollowup: McpToolDefinition<typeof agendarShape> = {
  name: "crm_schedule_followup",
  description:
    "Schedules a follow-up with the customer at a future time. Provide lead_id OR contact_id. WHEN: provide `in_hours` (time frame from now — e.g.: 72 for 'in three days') OR `promised_at` (absolute ISO 8601 instant). IF YOU DON'T KNOW WHAT DAY IT IS TODAY, USE `in_hours` — it's the right path and doesn't require guessing the date. One live follow-up per customer: if there's already one, the call returns agendado=false with the reason, and it's not an error — it's so you carry on without duplicating. THIS ISN'T AN APPOINTMENT AT A SET TIME: it's our internal decision to talk again. The customer doesn't find out, and nothing is reserved on anyone's calendar. If they CHOSE a time to be served, that's something else — use the booking tool, if you have one; if you don't, say someone from the team will confirm the time and DON'T record it as a follow-up.",
  inputSchema: agendarShape,
  category: "write",
  requiresRole: "ai_operator",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    // ⚠️ UM RELÓGIO SÓ para decidir E para ensinar. O modelo NÃO SABE QUE DIA É
    // HOJE — medido num turno real: pedido "daqui a três dias", ele mandou
    // `2023-10-13`, a data do treino dele. A recusa antiga dizia só "já passou",
    // que é verdade e é inútil: sem saber o agora, ele repetiu a MESMA data e
    // queimou os passos do turno. Quem recusa tem de devolver o que falta para
    // corrigir.
    const agora = new Date();

    // ⚠️ `in_hours` GANHA quando os dois vêm — e a primeira versão fazia o
    // contrário, "instante explícito é mais específico que prazo".
    //
    // A medição desmentiu: no turno real o modelo mandou os DOIS, com
    // `in_hours: 72` (a expressão fiel do que foi combinado) e um `promised_at`
    // fabricado a partir da data de criação do contato — porque ele não sabe que
    // dia é hoje. Preferir o campo explícito era preferir o palpite ao dado.
    //
    // Quem realmente conhece o instante manda só `promised_at`, e aí ele vale.
    const prometidoPara =
      input.in_hours !== undefined
        ? new Date(agora.getTime() + input.in_hours * 3_600_000).toISOString()
        : (input.promised_at ?? null);
    if (prometidoPara === null) {
      return {
        agendado: false,
        motivo: "quando_ausente",
        mensagem:
          "say WHEN: `in_hours` (time frame from now, e.g.: 72 for in three days) or `promised_at` (absolute ISO 8601 instant). If you don't know what day it is today, use `in_hours`.",
      };
    }

    const resultado = await agendaRetornoNoCrm(
      {
        admin: ctx.supabase,
        orgId: ctx.organizationId,
        actor: ctx.actor,
        requestId: ctx.requestId,
        agora,
      },
      { leadId: input.lead_id ?? null, contactId: input.contact_id ?? null },
      {
        motivo: input.reason,
        prometidoPara,
        promessa: input.promise,
        contexto: input.context ?? null,
      },
    );

    if (!resultado.ok) {
      if ("janela" in resultado) {
        const { minAheadMs, maxAheadMs } = resultado.janela;
        const agoraIso = agora.toISOString();
        const cedoDemais = new Date(agora.getTime() + minAheadMs).toISOString();
        const tardeDemais = new Date(agora.getTime() + maxAheadMs).toISOString();
        const ensino: Record<string, string> = {
          instante_invalido:
            `promised_at isn't a valid ISO 8601 date. NOW is ${agoraIso} — add the requested time frame to this instant and send the absolute result (e.g.: '${cedoDemais}').`,
          instante_no_passado:
            `the given date has already passed: NOW is ${agoraIso}. Add the agreed time frame to this instant and send the resulting absolute date — don't repeat the same date.`,
          instante_fora_da_janela:
            `time outside the acceptable window. NOW is ${agoraIso}; the follow-up has to fall between ${cedoDemais} and ${tardeDemais} (${duracaoLegivel(minAheadMs)} to ${duracaoLegivel(maxAheadMs)} from now).`,
          ja_existe_retorno:
            "this customer ALREADY has a follow-up scheduled — don't schedule another (avoids insisting with the same person several times). If you need to change the time, cancel the existing one first.",
        };
        return {
          agendado: false,
          motivo: resultado.codigo,
          mensagem: ensino[resultado.codigo] ?? "couldn't schedule the follow-up.",
          ...(resultado.existente
            ? {
                retorno_existente: {
                  id: resultado.existente.id,
                  quando: resultado.existente.quando,
                  motivo: resultado.existente.motivo,
                },
              }
            : {}),
        };
      }
      return {
        agendado: false,
        motivo: resultado.codigo,
        mensagem: ENSINO_DE_ALVO[resultado.codigo] ?? "target not found.",
      };
    }

    const a = actorAudit(ctx);
    await audit({
      action: "followup.scheduled",
      actorUserId: a.actorUserId,
      actorApiTokenId: ctx.apiTokenId,
      organizationId: ctx.organizationId,
      resourceType: "cron_job",
      resourceId: resultado.retorno.id,
      requestId: ctx.requestId,
      metadata: {
        ...a.metadataActor,
        via: "mcp",
        contact_id: resultado.retorno.contactId,
        lead_id: resultado.alvo?.leadId ?? null,
        quando: resultado.retorno.quando,
      },
    });

    return {
      agendado: true,
      retorno_id: resultado.retorno.id,
      quando: resultado.retorno.quando,
      lead_id: resultado.alvo?.leadId ?? null,
      contact_id: resultado.retorno.contactId,
      mensagem:
        "follow-up scheduled. End the turn now; the system will talk to the customer again at the agreed time.",
    };
  },
};

// ---------------------------------------------------------------------------
// crm_cancel_followup
// ---------------------------------------------------------------------------

const cancelarShape = {
  followup_id: z.string().uuid(),
  reason: z.string().min(1).max(200),
};

export const crmCancelFollowup: McpToolDefinition<typeof cancelarShape> = {
  name: "crm_cancel_followup",
  description:
    "Cancels a scheduled follow-up that hasn't triggered yet. Use it when the customer has already replied or the reason for the follow-up no longer exists — insisting with someone who already replied is harmful. A follow-up already triggered or already canceled returns cancelado=false, and that's not an error. It cancels the INTERNAL FOLLOW-UP, not an appointment at a set time: if the customer said they won't make a time agreed with them, this tool doesn't cancel that.",
  inputSchema: cancelarShape,
  category: "write",
  requiresRole: "ai_operator",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const resultado = await cancelaRetornoNoCrm(
      {
        admin: ctx.supabase,
        orgId: ctx.organizationId,
        actor: ctx.actor,
        requestId: ctx.requestId,
      },
      input.followup_id,
      { motivo: input.reason },
    );

    if (!resultado.ok) {
      return {
        cancelado: false,
        motivo: resultado.codigo,
        mensagem:
          resultado.codigo === "nao_encontrado"
            ? "there's no follow-up with that identifier in this organization."
            : "this follow-up has already happened or had already been canceled — there's nothing to cancel.",
        ...(resultado.existente ? { situacao: resultado.existente.situacao } : {}),
      };
    }

    const a = actorAudit(ctx);
    await audit({
      action: "followup.cancelled",
      actorUserId: a.actorUserId,
      actorApiTokenId: ctx.apiTokenId,
      organizationId: ctx.organizationId,
      resourceType: "cron_job",
      resourceId: resultado.retorno.id,
      requestId: ctx.requestId,
      metadata: {
        ...a.metadataActor,
        via: "mcp",
        contact_id: resultado.retorno.contactId,
        lead_id: resultado.alvo?.leadId ?? null,
      },
    });

    return {
      cancelado: true,
      retorno_id: resultado.retorno.id,
      contact_id: resultado.retorno.contactId,
      lead_id: resultado.alvo?.leadId ?? null,
    };
  },
};

// ---------------------------------------------------------------------------
// crm_list_followups
// ---------------------------------------------------------------------------

const listarShape = {
  lead_id: z.string().uuid().optional(),
  contact_id: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(100).default(20),
};

export const crmListFollowups: McpToolDefinition<typeof listarShape> = {
  name: "crm_list_followups",
  description:
    "Lists a customer's follow-ups (provide lead_id OR contact_id), from nearest to oldest. Each item brings situacao: 'agendado' (still to happen), 'disparado' (already happened), 'nao_disparado' (the company was stopped and the follow-up did NOT go out: don't tell the customer it went out) or 'cancelado' (someone canceled it, with motivo_do_cancelamento). New situacao values may appear in future versions: treat an unknown value as 'I don't know if it went out', never as 'it went out'. This is how you find out a human canceled the follow-up — if you find out, DON'T reschedule the same follow-up. It lists INTERNAL FOLLOW-UPS, not appointments at a set time. The same customer can have both, and finding nothing here doesn't mean they don't have an agreed time. In a support conversation, it lists only the follow-ups of this conversation's contact (without lead_id or contact_id, it uses that contact).",
  inputSchema: listarShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    // ── OS RETORNOS, DURANTE UM TURNO, SÃO OS DO CONTATO DESTA CONVERSA ─────
    //
    // Mesma regra de `crm_list_appointments`: sem alvo, o contato do turno;
    // `contact_id` de outro e `lead_id` cujo dono não é o do turno caem na
    // MESMA recusa — inclusive o alvo que não existe, que fora do turno tem
    // ensino próprio e aqui viraria oráculo de existência. Sem contato do
    // turno, nada muda.
    const doTurno = ctx.contatoDoTurno;
    const leadId = doTurno && input.lead_id === doTurno ? undefined : input.lead_id;
    if (doTurno) {
      const foraDoTurno =
        (input.contact_id !== undefined && input.contact_id !== doTurno) ||
        (leadId !== undefined &&
          (await contatoDoNegocio(
            { supabase: ctx.supabase, organizationId: ctx.organizationId, actor: ctx.actor, requestId: ctx.requestId },
            leadId,
          )) !== doTurno);
      if (foraDoTurno) {
        return {
          permitido: false,
          motivo: "fora_da_conversa",
          mensagem:
            "this conversation is with another person — the follow-ups of someone who isn't this customer aren't yours to see; carry on the conversation with whoever is talking.",
        };
      }
    }
    const resultado = await listaRetornosNoCrm(
      { admin: ctx.supabase, orgId: ctx.organizationId, actor: ctx.actor, requestId: ctx.requestId },
      { leadId: leadId ?? null, contactId: doTurno ?? input.contact_id ?? null },
      { limite: input.limit },
    );

    if (!resultado.ok) {
      return {
        retornos: [],
        motivo: resultado.codigo,
        mensagem: ENSINO_DE_ALVO[resultado.codigo] ?? "target not found.",
      };
    }

    return {
      lead_id: resultado.alvo.leadId,
      contact_id: resultado.alvo.contactId,
      retornos: resultado.retornos.map((r) => ({
        id: r.id,
        quando: r.quando,
        prometido_para: r.prometidoPara,
        situacao: r.situacao,
        motivo: r.motivo,
        promessa: r.promessa,
        cancelado_em: r.canceladoEm,
        motivo_do_cancelamento: r.motivoDoCancelamento,
      })),
    };
  },
};

// ---------------------------------------------------------------------------
// crm_list_at_risk_leads
// ---------------------------------------------------------------------------

const radarShape = {
  limit: z.number().int().min(1).max(200).default(50),
  /** Piso de horas sem movimento. Abaixo disso a demanda ainda está fresca. */
  min_hours: z.number().int().min(0).max(2000).optional(),
};

// A descrição declara `sem_proximo_passo` porque o dado chegar não basta: o
// modelo só usa o que a descrição promete. `carregaRadarDeRisco` já devolvia a
// lista desde o passo 4 do cap. 5, e sem esta linha ela viajava invisível — o
// equivalente, para o agente, de um campo que a tela recebe e não pinta.
export const crmListAtRiskLeads: McpToolDefinition<typeof radarShape> = {
  name: "crm_list_at_risk_leads",
  description:
    "Risk radar: the OPEN opportunities that passed their own stage's cooling window. Each item brings risk='critico'|'em_risco'|'em_voo' (em_voo = there's already a follow-up scheduled, the system keeps it alive), hours without movement, owner and the conversation. Sorted by urgency. It ALSO brings `sem_proximo_passo`: open requests for which nothing is scheduled to happen — each one is someone waiting with no forecast. Fields: contact_id, contact_name, horas_aberta and origem. These DON'T go away on their own: resolve each one by scheduling a follow-up for the item's contact_id or recording the outcome (crm_close_demand), as appropriate. `total_sem_proximo_passo` should be brought to zero; it's the only number here whose target is 0. In a support conversation, the radar covers only this conversation's contact.",
  inputSchema: radarShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const radar = await carregaRadarDeRisco(ctx.supabase, {
      organizationId: ctx.organizationId,
      // Escopo do turno nas CONSULTAS do radar, antes do corte: filtrar a
      // página depois esconderia negócios do próprio cliente.
      ...(ctx.contatoDoTurno ? { contactId: ctx.contatoDoTurno } : {}),
      limit: input.limit,
      ...(input.min_hours !== undefined ? { minHours: input.min_hours } : {}),
    });
    return radar;
  },
};

// ---------------------------------------------------------------------------
// crm_close_demand
// ---------------------------------------------------------------------------

const encerrarShape = {
  lead_id: z.string().uuid(),
  outcome: z.enum(["won", "lost"]),
  /** Obrigatório em `lost`: perder sem motivo não ensina nada a ninguém. */
  reason: z.string().min(1).max(500).optional(),
};

export const crmCloseDemand: McpToolDefinition<typeof encerrarShape> = {
  name: "crm_close_demand",
  description:
    "Closes the request: moves the opportunity to the pipeline's terminal stage as won (outcome='won') or lost (outcome='lost', with a required reason). It's the other side of follow-up: an open request needs a next step OR a recorded outcome. Idempotent — closing again returns the current state without changing anything.",
  inputSchema: encerrarShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    try {
      const { lead, jaEstava } = await encerraDemanda(
        ctx.supabase,
        {
          organization_id: ctx.organizationId,
          actor: ctx.actor,
          requestId: ctx.requestId,
        },
        { leadId: input.lead_id, desfecho: input.outcome, motivo: input.reason ?? null },
      );
      return {
        encerrado: true,
        ja_estava: jaEstava,
        lead_id: input.lead_id,
        desfecho: input.outcome,
        status: (lead as { status?: string }).status ?? null,
      };
    } catch (err) {
      // ApiError aqui é sempre recusa de NEGÓCIO (não existe, funil sem estágio
      // terminal, perda sem motivo). Vira ensino; o modelo corrige e segue.
      if (err instanceof ApiError) {
        return { encerrado: false, motivo: err.code, mensagem: err.message };
      }
      throw err;
    }
  },
};

// ---------------------------------------------------------------------------
// crm_propose_reactivation
// ---------------------------------------------------------------------------

const reativacaoShape = {
  lead_id: z.string().uuid(),
};

export const crmProposeReactivation: McpToolDefinition<typeof reativacaoShape> = {
  name: "crm_propose_reactivation",
  description:
    "Creates a proposal to get back in touch for an opportunity that cooled down. The proposal appears on the deal card for a human to approve; NOTHING is sent to the customer because of it, and it expires on its own if nobody decides. Refuses if there's already a live proposal or the deal has no linked customer.",
  inputSchema: reativacaoShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const { data: lead, error } = await ctx.supabase
      .from("crm_leads")
      .select("id, contact_id, stage_id, status")
      .eq("organization_id", ctx.organizationId)
      .eq("id", input.lead_id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!lead) {
      return {
        proposta_criada: false,
        motivo: "negocio_nao_encontrado",
        mensagem: ENSINO_DE_ALVO.negocio_nao_encontrado,
      };
    }
    const alvo = lead as { contact_id: string | null; stage_id: string; status: string };
    if (alvo.status !== "open") {
      return {
        proposta_criada: false,
        motivo: "negocio_encerrado",
        mensagem: "this deal has already been closed — there's no contact to resume.",
      };
    }
    if (!alvo.contact_id) {
      return {
        proposta_criada: false,
        motivo: "negocio_sem_contato",
        mensagem: ENSINO_DE_ALVO.negocio_sem_contato,
      };
    }

    // A janela da proposta é a MESMA que definiu o esfriamento (cabeçalho da
    // 0082): uma proposta que vence antes ou depois do prazo do estágio faria o
    // negócio sumir do quadro num ritmo que ninguém configurou.
    const { data: stage } = await ctx.supabase
      .from("crm_stages")
      .select("expected_duration_hours")
      .eq("organization_id", ctx.organizationId)
      .eq("id", alvo.stage_id)
      .maybeSingle();
    const { coldHours } = resolveStageWindow(
      stage as { expected_duration_hours: number | null } | null,
    );

    const proposta = await propoeReativacao(ctx.supabase, {
      organizationId: ctx.organizationId,
      leadId: input.lead_id,
      coldHours,
    });
    if (!proposta) {
      // `propoeReativacao` devolve null quando já existe proposta viva (ou o
      // negócio perdeu o contato entre a checagem e a criação). Não se inventa
      // aqui um motivo mais preciso do que a função pode garantir.
      return {
        proposta_criada: false,
        motivo: "ja_existe_proposta",
        mensagem:
          "this deal already has a re-engagement suggestion waiting for a person's decision — don't create another.",
      };
    }

    const a = actorAudit(ctx);
    await audit({
      action: "lead.reactivation_proposed",
      actorUserId: a.actorUserId,
      actorApiTokenId: ctx.apiTokenId,
      organizationId: ctx.organizationId,
      resourceType: "crm_lead",
      resourceId: input.lead_id,
      requestId: ctx.requestId,
      metadata: { ...a.metadataActor, via: "mcp", proposta_id: proposta.id },
    });

    return {
      proposta_criada: true,
      proposta_id: proposta.id,
      lead_id: input.lead_id,
      vence_em: proposta.expiresAt.toISOString(),
      mensagem:
        "suggestion recorded. A person needs to approve it before any message goes out to the customer.",
    };
  },
};

// ---------------------------------------------------------------------------
// crm_enroll_followup_flow
// ---------------------------------------------------------------------------

const inscreverShape = {
  contact_id: z.string().uuid(),
  /** O fluxo em que inscrever. `crm_list_followups` não lista fluxos; o operador escolhe na tela e o prompt traz o id. */
  flow_id: z.string().uuid(),
};

/**
 * Inscreve o contato num fluxo de acompanhamento já publicado.
 *
 * ⚠️ POR QUE ELA EXISTE, e por que não é `crm_schedule_followup` com outro nome:
 * aquela agenda UM toque e guarda a promessa em texto — quem decide o que dizer,
 * quantas vezes insistir e quando desistir continua sendo o PROMPT. Esta entrega
 * a cadência inteira ao fluxo, que é editável na tela, visível na fila e medido
 * por desfecho. O agente contribui com o que só ele sabe (que o atendimento
 * terminou sem o próximo horário marcado); o resto é configuração.
 *
 * ⚠️ RECUSA DE NEGÓCIO NÃO É EXCEÇÃO — mesma doutrina do cabeçalho deste arquivo.
 * "Já existe um acompanhamento vivo para este contato" é a resposta mais comum
 * (o índice único permite um por contato na organização inteira) e o modelo
 * precisa aprender e seguir, não receber um erro que o faça tentar de novo igual.
 */
export const crmEnrollFollowupFlow: McpToolDefinition<typeof inscreverShape> = {
  name: "crm_enroll_followup_flow",
  description:
    "Enrolls the customer in a follow-up already set up (a flow), which takes care of the rest: when to talk, what to say and when to stop. Use it when the conversation is over and there's still a reason to talk again later — for example, a maintenance follow-up. THIS DOESN'T TALK TO THE CUSTOMER NOW and doesn't reserve anything on their calendar: it's the follow-up starting to run. One live follow-up per customer: if there's already one, the response comes with inscrito=false and the reason, and it's NOT an error — carry on without trying again.",
  inputSchema: inscreverShape,
  category: "write",
  requiresRole: "ai_operator",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const { enrollFollowupFlow } = await import("@/lib/followup/enroll");

    const a = actorAudit(ctx);
    const r = await enrollFollowupFlow(createAdminClient(), {
      organizationId: ctx.organizationId,
      pointerId: input.flow_id,
      contactId: input.contact_id,
      actorUserId: a.actorUserId,
      requestId: ctx.requestId,
    });

    if (!r.ok) {
      // Recusa de negócio vira RESPOSTA. Só falha de infraestrutura sobe como
      // exceção — o wrapper do runtime a devolve como `{ error }` e o audit
      // marca a chamada como malsucedida.
      if (r.status >= 500) throw new ApiError(r.status, r.code, undefined, ctx.requestId, r.message);
      return {
        inscrito: false,
        motivo: r.code,
        mensagem: r.message,
      };
    }

    const enrollmentId = String((r.enrollment as { id?: unknown }).id ?? "");
    await audit({
      action: "followup_enrollment.created",
      actorUserId: a.actorUserId,
      actorApiTokenId: ctx.apiTokenId,
      organizationId: ctx.organizationId,
      resourceType: "followup_enrollment",
      resourceId: enrollmentId,
      requestId: ctx.requestId,
      metadata: { ...a.metadataActor, via: "mcp", flow_id: input.flow_id, contact_id: input.contact_id },
    });

    return {
      inscrito: true,
      enrollment_id: enrollmentId,
      mensagem:
        "follow-up started. Don't announce it to the customer: the follow-up itself talks to them, in its own time.",
    };
  },
};
