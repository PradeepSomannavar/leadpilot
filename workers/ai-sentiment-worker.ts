/** ai-sentiment-worker — classifies the sentiment of inbound messages. */

import { generateObject, type LanguageModel } from "ai";
import { z } from "zod";

import { costCents } from "@/lib/agent-engine/edge/llm/pricing";
import { resolveConversationAgent } from "@/lib/ai/agents/agent-of-the-conversation";
import { isAgentServing, needsLegacyRecovery } from "@/lib/ai/agents/in-air";
import { canSpendOnAi } from "@/lib/ai/budget/can-gastar";
import { computeCost } from "@/lib/ai/cost";
import { postNoticeToInbox, closeJevNotice } from "@/lib/ai/decision/notice";
import { JEV_MODEL } from "@/lib/ai/decision/customer";
import { measureMood, type MeasuredMood } from "@/lib/ai/decision/mood";
import { readJevConfig } from "@/lib/ai/decision/config";
import { consecutiveFailures } from "@/lib/ai/decision/circuit-breaker";
import { MOOD_KEYS, type MoodEngine } from "@/lib/ai/decision/mood-metadata";
import { notifyTeam, REQUEST_TASKS, type ObservedRequests } from "@/lib/ai/decision/requests";
import { effectiveTaskState, MOOD_TASK } from "@/lib/ai/decision/tasks";
import { jevErrorCode } from "@/lib/ai/decision/text";
import { decideConversationEligibilityViaSupabase } from "@/lib/ai/eligibility/query-supabase";
import {
  authorizationTtlMs,
  type ConversationDecision,
} from "@/lib/ai/eligibility/gate";
import { DEFAULT_CLASSIFIER_MODEL } from "@/lib/ai/gateway";
import { resolvePointModel } from "@/lib/ai/gateway-binding";
import { logInvocation, type LogInvocationInput } from "@/lib/ai/log-invocation";
import { DEFAULT_SENTIMENT_THRESHOLD, SENTIMENT_SYSTEM_PROMPT } from "@/lib/ai/prompts/sentiment";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { REDACTED_MESSAGE } from "@/lib/lgpd/cascata";
import { logger } from "@/lib/logger";
import { aiDispatchModeSchema } from "@/lib/schemas/settings";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadCurrentConversation, extractCustomerRequests } from "@/workers/ai-sentiment-worker.requests";

const SENTIMENT_MODEL = DEFAULT_CLASSIFIER_MODEL; // "anthropic/claude-haiku-4-5"
const CLASSIFY_TIMEOUT_MS = 5_000;



const sentimentSchema = z.object({
  sentiment_score: z
    .number()
    .min(0)
    .max(1)
    .describe("0 = very negative, 0.5 = neutral, 1 = very positive"),
  reasoning_short: z
    .string()
    .max(280)
    .describe("Short justification for the score, in AT MOST 100 characters"),
});

export interface SentimentResult {
  skipped: boolean;
  reason?: string;
  sentiment_score?: number;
}

export async function processSentiment(event: EventRow): Promise<SentimentResult> {
  try {
    const messageId =
      (event.payload?.["message_id"] as string | undefined) ?? event.entity_id ?? null;
    const conversationId = (event.payload?.["conversation_id"] as string | undefined) ?? null;
    if (!messageId) {
      return { skipped: true, reason: "missing_message_id" };
    }

    const admin = createAdminClient();



    const { data: org } = await admin
      .from("organizations")
      .select("settings, locale")
      .eq("id", event.organization_id)
      .maybeSingle();
    const ofOrg = org as { settings?: unknown; locale?: string | null } | null;
    const configJev = readJevConfig(ofOrg?.settings);
    const climateJev = effectiveTaskState(configJev, MOOD_TASK);

    const ordersRun = REQUEST_TASKS.some((t) => effectiveTaskState(configJev, t) !== "desligada");


    const { data: message, error: msgErr } = await admin
      .from("messages")
      .select("id, body, direction, conversation_id, organization_id, metadata, created_at")
      .eq("id", messageId)
      .eq("organization_id", event.organization_id)
      .maybeSingle();

    if (msgErr || !message) {
      return { skipped: true, reason: "message_not_found" };
    }


    if (message.direction !== "inbound") {
      return { skipped: true, reason: "not_inbound" };
    }



    const body = (message.body ?? "").trim();
    if (!body) {
      return { skipped: true, reason: "empty_body" };
    }



    const convIdToGate = conversationId ?? (message.conversation_id as string | null);
    let elegib: ConversationDecision | null = null;
    if (convIdToGate) {
      try {
        elegib = await decideConversationEligibilityViaSupabase(admin, {
          organizationId: event.organization_id,
          conversationId: convIdToGate,
          agora: new Date(),
          ttlMs: authorizationTtlMs(process.env),
        });
        if (elegib !== null && !elegib.permite) {
          return { skipped: true, reason: `nao_elegivel_para_ia:${elegib.motivo}` };
        }
      } catch {
        return { skipped: true, reason: "elegibilidade_indeterminada" };
      }
    }



    const contactOfTeam = elegib?.contatoDaEquipe === true;

    const ordersToThisContact = ordersRun && !contactOfTeam;



    const { data: conversation } = await admin
      .from("conversations")
      .select("id, channel_session_id, active_ai_agent_id, contact_id, is_group")
      .eq("id", message.conversation_id)
      .eq("organization_id", event.organization_id)
      .maybeSingle();



    let versionsPublishedInSession: string[] | null = null;
    if (conversation?.channel_session_id) {
      const { data: versions } = await admin
        .from("ai_agent_versions")
        .select("id, channel_session_id, status")
        .eq("organization_id", event.organization_id)
        .eq("channel_session_id", conversation.channel_session_id)
        .eq("status", "published");
      versionsPublishedInSession = (versions ?? []).map((v) => v.id as string);
    }

    const { data: candidates } = await admin
      .from("ai_agents")
      .select(
        "id, config, kind, is_active, paused_at, published_version_id, archived_at, priority, created_at",
      )
      .eq("organization_id", event.organization_id)
      .is("archived_at", null);



    if (!(candidates ?? []).some((c) => isAgentServing(c) || needsLegacyRecovery(c))) {
      return { skipped: true, reason: "nenhum_agente_no_ar" };
    }


    const resolvido = await resolvePointModel(
      "sentiment_classify",
      event.organization_id,
      SENTIMENT_MODEL,
      { naFaltaUsarOPadraoDaOrganizacao: true },
    );



    if (!resolvido && climateJev === "desligada" && !ordersToThisContact) {
      return { skipped: true, reason: "ai_gateway_key_missing" };
    }

    const { agente: agent, motivo: reasonAgent } = resolveConversationAgent(
      candidates ?? [],
      conversation
        ? {
            active_ai_agent_id: conversation.active_ai_agent_id as string | null,
            versoesPublicadasNaSessao: versionsPublishedInSession,
          }
        : null,
    );


    const agentConfig = (agent?.config as Record<string, unknown> | null) ?? {};
    const threshold =
      typeof agentConfig["sentiment_threshold"] === "number"
        ? agentConfig["sentiment_threshold"]
        : DEFAULT_SENTIMENT_THRESHOLD;

    const common = {
      organization_id: event.organization_id,


      agent_id: agent?.id ?? null,
      conversation_id: conversationId ?? message.conversation_id ?? null,
      message_id: messageId,
      invocation_kind: "sentiment_classify",
    } satisfies Partial<LogInvocationInput>;



    const budget = await canSpendOnAi(event.organization_id, "sentiment_classify");
    if (!budget.pode) {
      logger.info("[ai-sentiment-worker] clima não medido: teto de gasto de IA atingido", {
        organization_id: event.organization_id,
        message_id: messageId,
        gasto_cents: budget.gastoCents,
        teto_cents: budget.tetoCents,
      });
      return { skipped: true, reason: "orcamento_de_ia_estourado" };
    }



    const orders: Promise<ObservedRequests | null> = ordersToThisContact
      ? extractCustomerRequests(admin, {
          organizationId: event.organization_id,
          messageId,
          conversationId: conversation?.id ?? null,
          sessaoId: (conversation?.channel_session_id as string | null | undefined) ?? null,
          contactId: conversation?.contact_id ?? null,
          grupo: conversation?.is_group === true,
          iaPodeResponder: elegib?.permite === true,


          atendimentoExterno:
            aiDispatchModeSchema.parse((ofOrg?.settings as { ai_dispatch_mode?: unknown } | null | undefined)?.ai_dispatch_mode) ===
            "external",
          agentId: agent?.id ?? null,
          config: configJev,
          mensagem: body,
          idioma: normalizeLanguage(ofOrg?.locale ?? null),
        })
      : Promise.resolve(null);


    let climateCalledOnePerson = false;
    try {


      if (!resolvido && climateJev === "desligada") {
        return { skipped: true, reason: "ai_gateway_key_missing" };
      }



      const climate: MeasuredMood | null = climateJev !== "desligada"
        ? await measureMood({ organizationId: event.organization_id, mensagem: body })
        : null;

      if (climate?.ok) {
        await closeJevNotice(admin, event.organization_id);
      }




      const recordMeasurementJev = (decided: boolean): void => {
        if (!climate?.ok) return;
        logInvocation({
          ...common,
          provider: "typesafe",
          model: `typesafe/${climate.modelo}`,
          origem_da_escolha: decided ? "jev" : "jev_observacao",
          prompt_tokens: climate.tokensDeEntrada,
          completion_tokens: climate.tokensDeSaida,
          latency_ms: climate.latenciaMs,


          cost_cents: costCents(climate.modelo, {
            inputTokens: climate.tokensDeEntrada,
            outputTokens: climate.tokensDeSaida,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          }),
          finish_reason: null,
        });
      };

      const jevFailedInNetwork = climate !== null && !climate.ok && climate.tentouRede ? climate : null;

      const warnIfRequiresAction = async (reserveMeasured: boolean): Promise<void> => {
        if (!jevFailedInNetwork?.exigeAcao) return;
        await postNoticeToInbox(admin, {
          organizationId: event.organization_id,
          idioma: normalizeLanguage(ofOrg?.locale ?? null),
          motivo: jevFailedInNetwork.motivo,
          temReserva: reserveMeasured,
        });
      };
      const recordFailureJev = (): void => {
        if (jevFailedInNetwork === null) return;
        logInvocation({
          ...common,
          provider: "typesafe",
          model: `typesafe/${JEV_MODEL}`,
          origem_da_escolha: "jev",
          prompt_tokens: 0,
          completion_tokens: 0,
          latency_ms: jevFailedInNetwork.latenciaMs,
          cost_cents: 0,
          finish_reason: "error",
          error_code: jevErrorCode(jevFailedInNetwork.motivo),
          error_payload: { motivo: jevFailedInNetwork.motivo },
        });
      };

      let decision: { score: number; engine: MoodEngine; latenciaMs: number };
      if (climate?.ok && (climateJev === "decidindo" || resolvido === null)) {
        decision = { score: climate.score01, engine: "jev", latenciaMs: climate.latenciaMs };
      } else if (resolvido === null) {
        recordFailureJev();
        if (jevFailedInNetwork) {
          await warnIfRequiresAction(false);


          if (
            !jevFailedInNetwork.exigeAcao &&
            consecutiveFailures({ organizationId: event.organization_id, tarefa: MOOD_TASK.id }) >=
              FAILURES_FOLLOWED_TO_WARN_WITHOUT_RESERVE
          ) {
            await postNoticeToInbox(admin, {
              organizationId: event.organization_id,
              idioma: normalizeLanguage(ofOrg?.locale ?? null),
              motivo: jevFailedInNetwork.motivo,
              temReserva: false,
              quedaSustentada: true,
            });
          }
          return { skipped: true, reason: "jev_falhou_sem_reserva" };
        }


        return {
          skipped: true,
          reason: climate?.ok === false ? `jev_${climate.motivo}` : "ai_gateway_key_missing",
        };
      } else {

        const reservation = climate !== null && !climate.ok && climate.motivo !== "sem_credencial";
        const origin = reservation ? ({ origem_da_escolha: "reserva_do_jev" } as const) : {};
        const start = Date.now();
        let measured: Awaited<ReturnType<typeof sortWithLlm>> | null = null;
        let errorOfIa: unknown = null;
        try {
          measured = await sortWithLlm(resolvido.model, body);
        } catch (err) {
          errorOfIa = err;


          logInvocation({
            ...common,
            ...(climate?.ok ? ({ origem_da_escolha: "jev_cobriu" } as const) : {}),


            provider: resolvido.provider,
            model: resolvido.modelId,
            prompt_tokens: 0,
            completion_tokens: 0,
            latency_ms: Date.now() - start,
            cost_cents: 0,
            finish_reason: "error",
            error_payload: { message: err instanceof Error ? err.message : String(err) },
          });
        }
        if (measured !== null) {
          const latencyMs = Date.now() - start;
          logInvocation({
            ...common,
            ...origin,


            provider: resolvido.provider,
            model: resolvido.modelId,
            prompt_tokens: measured.promptTokens,
            completion_tokens: measured.completionTokens,
            latency_ms: latencyMs,
            cost_cents: await computeCost({
              model: resolvido.modelId,
              promptTokens: measured.promptTokens,
              completionTokens: measured.completionTokens,
            }),
            finish_reason: null,
          });
          decision = { score: measured.score, engine: "llm", latenciaMs: latencyMs };
          await warnIfRequiresAction(true);
        } else if (climate?.ok) {


          decision = { score: climate.score01, engine: "jev", latenciaMs: climate.latenciaMs };
        } else {


          recordFailureJev();
          await warnIfRequiresAction(false);
          throw errorOfIa;
        }
      }

      recordMeasurementJev(decision.engine === "jev");


      const existingMetadata = (message.metadata as Record<string, unknown> | null) ?? {};
      const updatedMetadata = {
        ...existingMetadata,
        [MOOD_KEYS.nota]: decision.score,
        sentiment_latency_ms: decision.latenciaMs,
        [MOOD_KEYS.motor]: decision.engine,


        [MOOD_KEYS.limiar]: threshold,
        ...(climate?.ok
          ? { [MOOD_KEYS.notaDoJev]: climate.score01, [MOOD_KEYS.modeloDoJev]: climate.modelo }
          : {}),
      };

      const { error: updateErr } = await admin
        .from("messages")
        .update({ metadata: updatedMetadata })
        .eq("id", messageId)
        .eq("organization_id", event.organization_id)




        .filter("body", "isdistinct", REDACTED_MESSAGE);

      if (updateErr) {
        console.warn("[ai-sentiment-worker] metadata update failed", {
          message_id: messageId,
          error: updateErr.message,
        });
      }



      if (decision.score < threshold && !contactOfTeam) {
        const { error: emitErr } = await admin.rpc(
          "emit_event" as never,
          {
            p_event_type: "ai.sentiment_alert",
            p_entity_kind: "message",
            p_entity_id: messageId,
            p_payload: {
              message_id: messageId,
              conversation_id: conversationId ?? message.conversation_id ?? null,
              [MOOD_KEYS.nota]: decision.score,


              [MOOD_KEYS.motor]: decision.engine,
            },


            p_metadata: {
              source: "ai-sentiment-worker",
              threshold,
              agent_id: agent?.id ?? null,
              agente_resolvido_por: reasonAgent,
            },
            p_organization_id: event.organization_id,
          } as never,
        );

        if (emitErr) {
          console.warn("[ai-sentiment-worker] ai.sentiment_alert emit failed", {
            message_id: messageId,
            error: emitErr.message,
          });
        } else {
          climateCalledOnePerson = true;
        }
      }

      return { skipped: false, sentiment_score: decision.score };
    } finally {
      const observados = await orders;
      if (observados) {
        await notifyTeam(admin, observados, { chamouUmaPessoa: climateCalledOnePerson }, () =>
          loadCurrentConversation(
            admin,
            event.organization_id,
            observados.entrada.conversationId,
            (message.created_at as string | null | undefined) ?? null,
          ),
        );
      }
    }
  } catch (err) {

    console.warn("[ai-sentiment-worker] sentiment_classify_failed", {
      event_id: event.id,
      error: err instanceof Error ? err.message : String(err),
    });
    return { skipped: true, reason: "classify_failed" };
  }
}

async function sortWithLlm(
  model: LanguageModel,
  body: string,
): Promise<{ score: number; promptTokens: number; completionTokens: number }> {
  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), CLASSIFY_TIMEOUT_MS);
  try {
    const generated = await generateObject({
      model,
      schema: sentimentSchema,
      system: SENTIMENT_SYSTEM_PROMPT,
      prompt: body,
      temperature: 0,


      maxOutputTokens: 256,
      abortSignal: abortController.signal,
    });
    const usage = generated.usage as
      | { inputTokens?: number; outputTokens?: number; promptTokens?: number; completionTokens?: number }
      | undefined;
    return {
      score: generated.object.sentiment_score,
      promptTokens: usage?.inputTokens ?? usage?.promptTokens ?? 0,
      completionTokens: usage?.outputTokens ?? usage?.completionTokens ?? 0,
    };
  } finally {
    clearTimeout(timeout);
  }
}


const FAILURES_FOLLOWED_TO_WARN_WITHOUT_RESERVE = 5;
