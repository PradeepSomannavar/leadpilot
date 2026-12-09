import { assertCalendarEffectSupabase } from "@/lib/calendar/efeito";
import { calendarProtectionSupabase } from "@/lib/calendar/protecao-followup";
import {
  CalendarSkipError,
  MOTIVO_DO_PULO,
  decideAtSend,
  readSendChoice,
  type SendChoice,
} from "@/lib/calendar/escolha-no-envio";

import { registerAction } from "@/lib/automation/actions";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import { serviceForAutomation } from "@/lib/customer-service/origem-automacao";
import { assertServiceBoundarySupabase } from "@/lib/customer-service/origem";
import type { ServiceBoundary } from "@/lib/customer-service/fronteira";
import { deferUntilWindowOpens } from "@/lib/automation/janela-do-canal";
import { checkDailyLimit, spaceOutSend } from "@/lib/automation/throttle";
import { reportSend, type SentMessage } from "@/lib/automation/desfecho-do-envio";
import { formDataFromContext } from "@/lib/automation/dados-do-formulario";
import { checkContactGuards } from "@/lib/automation/guarda-do-contato";
import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { generateFormOutreach } from "@/lib/agent-engine/agent/abordagem-de-formulario";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { authorizeContactForAi } from "@/lib/ai/elegibilidade/autorizacao";
import { decideChannelPreGoLiveViaSupabase } from "@/lib/ai/elegibilidade/consulta-pre-go-live";
import { errorMessage } from "@/lib/automation/actions/erro-legivel";
import {
  commercialRequiresHumanViaSupabase,
  blocksDueToCommercialRestriction,
  commercialExcerptInOutput,
} from "@/lib/escalation/assunto-comercial";
import { triggerHandoff } from "@/lib/ai/handoff/orchestrator";

const TYPE = "send_ai_message";


async function customerWaitResponse(ctx: ActionCtx, conversationId: string): Promise<boolean> {
  try {
    const { data, error } = await ctx.admin
      .from("messages")
      .select("direction")
      .eq("organization_id", ctx.organizationId)
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return true;
    return (data as { direction?: string } | null)?.direction === "inbound";
  } catch {
    return true;
  }
}


function skipByCalendar(err: unknown): ActionResultDetail | null {
  if (!(err instanceof CalendarSkipError)) return null;
  return {
    type: TYPE,
    status: "skipped",
    detail: { reason: MOTIVO_DO_PULO, appointment_id: err.protection.appointment_id },
  };
}

async function postponeUntil(ctx: ActionCtx, config: Record<string, unknown>): Promise<string | null> {
  const choice = readSendChoice(config);
  const contactLocal = checkContactGuards(ctx);


  if (!contactLocal.ok) return null;
  const protection = (await calendarProtectionSupabase(ctx.admin, ctx.organizationId, [contactLocal.contact.id])).get(contactLocal.contact.id)!;
  if (protection.motivo === "leitura_indisponivel") throw new Error("agenda_read_failed");

  const decision = decideAtSend(protection, choice);
  if (decision.acao === "adiar") return decision.reavaliar_em;
  if (decision.acao === "pular") ctx.anotarPuloPelaAgenda?.(decision.appointment_id);
  const sessionId = typeof config.channel_session_id === "string" ? config.channel_session_id : null;
  if (!sessionId) return null;
  const outsideOfWindow = await deferUntilWindowOpens(ctx.admin, ctx.organizationId, sessionId);
  if (outsideOfWindow) return outsideOfWindow;
  const daily = await checkDailyLimit(ctx.admin, ctx.organizationId, sessionId);
  return daily.allowed ? null : (daily.retry_at ?? null);
}

async function execute(ctx: ActionCtx, config: Record<string, unknown>): Promise<ActionResultDetail> {
  const sessionId = typeof config.channel_session_id === "string" ? config.channel_session_id : null;
  const agentId = typeof config.agent_id === "string" ? config.agent_id : null;
  const instruction = typeof config.instruction === "string" ? config.instruction.trim() : "";
  if (!sessionId || !agentId || !instruction) {
    return { type: TYPE, status: "failed", error: "missing_config" };
  }



  // Source-inspected names are declared in motivo-de-parada-tem-frase.test.ts.
  const guarda = checkContactGuards(ctx);
  if (!guarda.ok) return { type: TYPE, status: "skipped", detail: { reason: guarda.reason } };
  const contact = guarda.contact;



  const choice: SendChoice = readSendChoice(config);
  const contextOfSending = { organizationId: ctx.organizationId, contactId: contact.id, escolhaNoEnvio: choice };



  try {
    const acesso = await decideChannelPreGoLiveViaSupabase(ctx.admin, {
      organizationId: ctx.organizationId,
      channelSessionId: sessionId,
      contactPhoneNumber: contact.phone_number,
    });
    if (!acesso.permite) {
      return { type: TYPE, status: "skipped", detail: { reason: acesso.motivo } };
    }
  } catch (err) {
    return {
      type: TYPE,
      status: "skipped",
      detail: {
        reason: "elegibilidade_indeterminada",
        error: errorMessage(err, 160),
      },
    };
  }


  //
  let pool;
  try {
    pool = getRequestPool();
  } catch {


    return { type: TYPE, status: "failed", error: "ia_indisponivel", detail: { reason: "ia_indisponivel" } };
  }

  const { dados: dataLocal, origem: origin, origemDaAbordagem: originOfApproach } = await formDataFromContext(ctx);

  let boundary: ServiceBoundary;
  try { boundary = await serviceForAutomation(ctx, contact.id, sessionId); }
  catch (error) { return { type: TYPE, status: "failed", error: errorMessage(error) }; }

  if (ctx.puloCongeladoPelaAgenda) {
    return {
      type: TYPE,
      status: "skipped",
      detail: { reason: MOTIVO_DO_PULO, appointment_id: ctx.puloCongeladoPelaAgenda.appointment_id },
    };
  }
  let text: string;
  try {
    await assertCalendarEffectSupabase(ctx.admin, contextOfSending);
    const gerado = await generateFormOutreach(pool, llmEdgeConfigFromEnv(env), {
      tenantId: ctx.organizationId,
      agentId,
      leadId: contact.id,
      instrucao: instruction,
      origem: origin,
      dados: dataLocal,
      origemDaAbordagem: originOfApproach,
    });
    if (!gerado.ok) {
      return { type: TYPE, status: "failed", error: gerado.reason, detail: { reason: gerado.reason } };
    }
    text = gerado.texto;
  } catch (err) {

    const skip = skipByCalendar(err);
    if (skip) return skip;

    const cause = errorMessage(err);
    logger.error("[automation.send_ai_message] a IA não conseguiu escrever", {
      organizationId: ctx.organizationId,
      ruleId: ctx.ruleId,
      agentId,
      causa: cause,
    });
    return { type: TYPE, status: "failed", error: cause };
  }


  try {
    const conversationId = boundary.conversation_id;
    await assertServiceBoundarySupabase(ctx.admin, boundary);


    await authorizeContactForAi(ctx.admin, {
      organizationId: ctx.organizationId,
      contactId: contact.id,
      reason: `automacao:${ctx.ruleId}`,
    });



    const bar = (body: string) =>
      blocksDueToCommercialRestriction(
        body,
        () => commercialRequiresHumanViaSupabase(ctx.admin, ctx.organizationId),
        (messageLocal, context) =>
          logger.warn(`[automation.send_ai_message] ${messageLocal}`, {
            organizationId: ctx.organizationId,
            ruleId: ctx.ruleId,
            ...context,
          }),
      );
    let previousVeto: { texto_barrado: string; trecho: string | null } | null = null;
    if (await bar(text)) {


      if (await customerWaitResponse(ctx, conversationId)) {
        logger.info("[automation.send_ai_message] mensagem não enviada — restrição comercial, cliente esperando resposta", {
          organizationId: ctx.organizationId,
          ruleId: ctx.ruleId,
          conversationId,
        });
        const lead = ctx.context.lead as { id?: string } | undefined;
        const handoff = await triggerHandoff({
          serviceBoundary: boundary,
          conversationId,
          organizationId: ctx.organizationId,
          reason: "restricao_comercial",
          origem: "runtime_nativo",
          motivoTexto: "Commercial reply blocked; amounts and negotiation are exclusive to the team.",
          leadId: lead?.id ?? null,
          metadata: { source: "automation_rule", acao: TYPE, rule_id: ctx.ruleId },
        });


        return {
          type: TYPE,
          status: "skipped",
          detail: handoff.triggered
            ? { reason: "commercial_requires_human", conversation_id: conversationId, passagem_para_a_equipe: true }
            : {
                reason: "commercial_requires_human_sem_passagem",
                conversation_id: conversationId,
                passagem_para_a_equipe: false,
              },
        };
      }
      const first = { texto: text, trecho: commercialExcerptInOutput(text) };
      logger.info("[automation.send_ai_message] texto barrado pela restrição comercial — escrevendo de novo", {
        organizationId: ctx.organizationId,
        ruleId: ctx.ruleId,
        conversationId,
      });
      let gerado: Awaited<ReturnType<typeof generateFormOutreach>>;
      try {
        gerado = await generateFormOutreach(pool, llmEdgeConfigFromEnv(env), {
          tenantId: ctx.organizationId,
          agentId,
          leadId: contact.id,
          instrucao: instruction,
          origem: origin,
          dados: dataLocal,
          origemDaAbordagem: originOfApproach,
          tentativaBarrada: first,
        });
      } catch (err) {
        const skip = skipByCalendar(err);
        if (skip) return skip;
        return { type: TYPE, status: "failed", error: errorMessage(err) };
      }
      if (!gerado.ok) {
        return { type: TYPE, status: "failed", error: gerado.reason, detail: { reason: gerado.reason } };
      }
      if (await bar(gerado.texto)) {
        return {
          type: TYPE,
          status: "skipped",
          detail: {
            reason: "commercial_requires_human_duas_tentativas",
            conversation_id: conversationId,
            textos_barrados: [first.texto, gerado.texto],
            trecho: commercialExcerptInOutput(gerado.texto),
          },
        };
      }
      previousVeto = { texto_barrado: first.texto, trecho: first.trecho };
      text = gerado.texto;
    }

    await spaceOutSend(sessionId);
    const message = await sendMessageHandler(
      ctx.admin,
      {
        organization_id: ctx.organizationId,
        serviceBoundary: boundary,
        proactiveContext: contextOfSending,

        actor: {
          type: "webhook_source",
          id: ctx.ruleId,
          textoEscritoPelaIA: true,
          agent_id: agentId,
        },
        requestId: `rule:${ctx.ruleId}`,
      },
      { conversation_id: conversationId, type: "text", body: text } as Parameters<
        typeof sendMessageHandler
      >[2],
    );
    const outcome = await reportSend(
      ctx,
      TYPE,
      message as unknown as SentMessage,
      conversationId,
    );


    outcome.detail = {
      ...(outcome.detail ?? {}),
      texto_gerado: text,
      ...(previousVeto !== null ? { veto_anterior: previousVeto } : {}),
    };
    return outcome;
  } catch (err) {
    const skip = skipByCalendar(err);
    if (skip) return skip;
    return {
      type: TYPE,
      status: "failed",
      error: errorMessage(err),
    };
  }
}

registerAction({ type: TYPE, postponeUntil, execute });
