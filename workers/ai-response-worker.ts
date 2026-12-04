import { recordLegacyNotice } from "@/lib/ai/agents/legacy-notice";
import { serviceFromMessage } from "@/lib/atendimento/origem-mensagem";
import { assertServiceBoundarySupabase } from "@/lib/atendimento/origem";
import type { ServiceBoundary } from "@/lib/atendimento/fronteira";
/**
 * ai-response-worker — pipeline that consumes `message.received` events and
 * produces an AI-generated outbound message + `message.send_requested` event.
 */

import { generateText, type LanguageModel } from "ai";

import { gatewayConfig, gatewayHeaders } from "@/lib/ai/gateway";
import { embedText } from "@/lib/ai/embed";
import { MODELO_DE_EMBEDDING_DO_GOOGLE } from "@/lib/ai/embeddings/chave";
import { getBudgetStatus, type BudgetStatus } from "@/lib/ai/budget/check";
import {
  AVISO_CORPO,
  AVISO_TITULO,
  BLOQUEIO_TITULO,
  CORPO_TETO_DO_PLANO,
  corpoDoBloqueio,
  decidirOrcamento,
  decidirTetoDoPlano,
  HANDOFF_REASON_ORCAMENTO,
  TITULO_TETO_DO_PLANO,
} from "@/lib/agent-engine/edge/llm/orcamento";
import type { OrigemDaChaveLlm } from "@/lib/agent-engine/edge/llm/credentials";
import { computeCost } from "@/lib/ai/cost";
import { silencioVigente } from "@/lib/inbox/comando-da-conversa";
import { logInvocation } from "@/lib/ai/log-invocation";
import { elegivelParaWorkerLegado, precisaRecuperarLegado } from "@/lib/ai/agents/no-ar";
import { renderSystemPrompt } from "@/lib/ai/render-system-prompt";
import { triggerHandoff } from "@/lib/ai/handoff/orchestrator";
import { decidirElegibilidadeDaConversaViaSupabase } from "@/lib/ai/elegibilidade/consulta-supabase";
import { ttlDaAutorizacaoMs } from "@/lib/ai/elegibilidade/gate";
import { donoHumanoVetaIA, lerModoIaComDono } from "@/lib/ai/elegibilidade/ia-com-dono";
import { checkG1, checkG3, checkG4Legal, checkG4Stage } from "@/lib/ai/handoff/triggers";
import type {
  BotContext,
  BotResponse,
  Citation,
  GuardDecision,
  RagHit,
  RecentMessage,
  SkipDecision,
} from "@/lib/ai/types";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { resolverModeloDoPonto } from "@/lib/ai/gateway-binding";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

const RECENT_MESSAGES_LIMIT = 20;
const RAG_TOP_K = 5;

const RAG_THRESHOLD = 0.4;




const THRESHOLD_OF_TRUST_G_3 = 0.5;
const WINDOW_24_H_MS = 24 * 60 * 60 * 1000;
const HANDOFF_RECENT_GUARD_MS = 5_000;

export interface ProcessResult {
  status: "sent_to_dispatch" | "skipped" | "error";
  reason?: string;
  detail?: string;
  outbound_message_id?: string;
}

export async function processMessageReceived(row: EventRow): Promise<ProcessResult> {
  const messageId = (row.payload?.["message_id"] as string | undefined) ?? row.entity_id ?? null;
  const conversationId = (row.payload?.["conversation_id"] as string | undefined) ?? null;
  if (!messageId || !conversationId) {
    return {
      status: "skipped",
      reason: "conversation_not_found",
      detail: "missing message_id/conversation_id in event payload",
    };
  }

  const decision = await buildContext({
    organizationId: row.organization_id,
    conversationId,
    messageId,
  });

  if (decision.kind === "skip") {
    logger.info("[ai-response-worker] skip", {
      reason: decision.reason,
      detail: decision.detail,
      conversation_id: conversationId,
      message_id: messageId,
    });
    return { status: "skipped", reason: decision.reason, detail: decision.detail };
  }

  const ctx = decision.context;
  const boundary = await serviceFromMessage(
    createAdminClient(),
    ctx.organization_id,
    ctx.message_id,
  );
  if (
    !boundary ||
    boundary.contact_id !== ctx.contact_id ||
    boundary.conversation_id !== ctx.conversation_id
  )
    return { status: "skipped", reason: "service_boundary_stale" };
  try {
    await assertServiceBoundarySupabase(createAdminClient(), boundary);
  } catch {
    return { status: "skipped", reason: "service_boundary_stale" };
  }
  ctx.serviceBoundary = boundary;



  const leadId = await resolveLeadId(ctx.organization_id, ctx.contact_id);

  if (checkG1(ctx.inbound_body)) {
    await triggerHandoff({
      conversationId: ctx.conversation_id,
      serviceBoundary: ctx.serviceBoundary,
      organizationId: ctx.organization_id,
      reason: "requested_human",
      origem: "legado_pedido",
      leadId,
      metadata: { message_id: ctx.message_id, source: "g1_regex" },
    });
    return { status: "skipped", reason: "handoff_g1_requested_human" };
  }

  if (checkG4Legal(ctx.inbound_body)) {
    await triggerHandoff({
      conversationId: ctx.conversation_id,
      serviceBoundary: ctx.serviceBoundary,
      organizationId: ctx.organization_id,
      reason: "legal_mention",
      origem: "legado_juridico",
      leadId,
      metadata: { message_id: ctx.message_id, source: "g4_legal_regex" },
    });
    return { status: "skipped", reason: "handoff_g4_legal" };
  }

  const stageRequiresHuman = await checkG4Stage(leadId, ctx.organization_id);
  if (stageRequiresHuman) {
    await triggerHandoff({
      conversationId: ctx.conversation_id,
      serviceBoundary: ctx.serviceBoundary,
      organizationId: ctx.organization_id,
      reason: "critical_stage",
      origem: "legado_etapa",
      leadId,
      metadata: { message_id: ctx.message_id, source: "g4_stage_requires_human" },
    });
    return { status: "skipped", reason: "handoff_g4_stage" };
  }

  if (!elegivelParaWorkerLegado(ctx.agent)) {
    return {
      status: "skipped",
      reason: "agent_inactive_or_missing",
      detail: "legacy_recovery_required",
    };
  }



  const resolvido = await resolverModeloDoPonto(
    "bot_respond",
    ctx.organization_id,
    ctx.agent.model,
  );
  const model = resolvido?.model ?? null;
  if (!model || !resolvido) {
    logger.warn("[ai-response-worker] modelo do agente sem provider configurado", {
      organization_id: ctx.organization_id,
      agent_id: ctx.agent.id,
      model: ctx.agent.model,
    });
    return {
      status: "skipped",
      reason: "ai_gateway_key_missing",
      detail: `no configured key serves the model "${ctx.agent.model}"`,
    };
  }



  const veto = await vetoByCeilingOfGasto({
    orgId: ctx.organization_id,
    conversationId: ctx.conversation_id,
    serviceBoundary: ctx.serviceBoundary,
    leadId,


    origemDaChave: resolvido.origem === "padrao" ? "chave_da_instalacao" : "credencial_da_organizacao",
  });
  if (veto !== null) {
    logger.info("[ai-response-worker] skip", {
      reason: veto.reason,
      detail: veto.detail,
      conversation_id: conversationId,
      message_id: messageId,
    });
    return { status: "skipped", reason: veto.reason, detail: veto.detail };
  }



  try {
    const response = await invokeBot(ctx, model);
    const post = postProcess(response.text);



    const confidence = response.citations[0]?.similarity ?? null;
    if (
      checkG3({
        confidence,
        outputText: response.text,
        threshold: THRESHOLD_OF_TRUST_G_3,
      })
    ) {
      const persisted = await persistAndDispatch(ctx, response, post.text, {
        skipDispatch: true,
        handoffReason: "low_confidence",
      });
      await triggerHandoff({
        conversationId: ctx.conversation_id,
        serviceBoundary: ctx.serviceBoundary,
        organizationId: ctx.organization_id,
        reason: "low_confidence",
        origem: "legado_confianca",
        leadId,
        metadata: {
          message_id: ctx.message_id,
          outbound_message_id: persisted.outbound_message_id,
          confidence,
          limiar: THRESHOLD_OF_TRUST_G_3,
          source: "g3_low_confidence",
        },
      });
      logInvocation({
        organization_id: ctx.organization_id,
        agent_id: ctx.agent.id,
        conversation_id: ctx.conversation_id,
        message_id: persisted.outbound_message_id,
        invocation_kind: "bot_respond",


        provider: resolvido.provider,
        model: resolvido.modelId,
        prompt_tokens: response.prompt_tokens,
        completion_tokens: response.completion_tokens,
        latency_ms: response.latency_ms,
        cost_cents: await computeCost({
          model: resolvido.modelId,
          promptTokens: response.prompt_tokens,
          completionTokens: response.completion_tokens,
        }),
        finish_reason: response.finish_reason,
        citations: response.citations as unknown as Array<Record<string, unknown>>,
      });
      return {
        status: "skipped",
        reason: "handoff_g3_low_confidence",
        outbound_message_id: persisted.outbound_message_id,
      };
    }

    const persisted = await persistAndDispatch(ctx, response, post.text);
    logInvocation({
      organization_id: ctx.organization_id,
      agent_id: ctx.agent.id,
      conversation_id: ctx.conversation_id,
      message_id: persisted.outbound_message_id,
      invocation_kind: "bot_respond",

      provider: resolvido.provider,
      model: resolvido.modelId,
      prompt_tokens: response.prompt_tokens,
      completion_tokens: response.completion_tokens,
      latency_ms: response.latency_ms,
      cost_cents: await computeCost({
        model: resolvido.modelId,
        promptTokens: response.prompt_tokens,
        completionTokens: response.completion_tokens,
      }),
      finish_reason: response.finish_reason,
      citations: response.citations as unknown as Array<Record<string, unknown>>,
    });
    return { status: "sent_to_dispatch", outbound_message_id: persisted.outbound_message_id };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    logger.error("[ai-response-worker] invocation failed", {
      conversation_id: ctx.conversation_id,
      message_id: ctx.message_id,
      error: detail,
    });
    logInvocation({
      organization_id: ctx.organization_id,
      agent_id: ctx.agent.id,
      conversation_id: ctx.conversation_id,
      message_id: ctx.message_id,
      invocation_kind: "bot_respond",


      provider: resolvido.provider,
      model: resolvido.modelId,
      prompt_tokens: 0,
      completion_tokens: 0,
      latency_ms: 0,
      cost_cents: 0,
      finish_reason: "error",
      error_payload: { message: detail },
    });
    return { status: "error", detail };
  }
}







async function vetoByCeilingOfGasto(target: {
  serviceBoundary?: ServiceBoundary;
  orgId: string;
  conversationId: string;
  leadId: string | null;
  origemDaChave: OrigemDaChaveLlm;
}): Promise<SkipDecision | null> {
  const orgId = target.orgId;
  let status: BudgetStatus;
  try {


    status = await getBudgetStatus(orgId);
  } catch (err) {
    logger.warn("[ai-response] orçamento não pôde ser lido — a resposta SEGUE sem teto", {
      organization_id: orgId,
      causa: err instanceof Error ? err.message : String(err),
    });
    return null;
  }



  if (status.enforcement_env === "off") return null;

  const admin = createAdminClient();



  if (target.origemDaChave === "chave_da_instalacao") {
    const vetoPlan = await vetoByCeilingPlan(admin, target, {
      gastoCents: status.current_month_consumed_cents,
      chave: status.enforcement_env,
    });
    if (vetoPlan !== null) return vetoPlan;
  }



  if (status.enforcement_mode === "off") return null;


  const startDoMonth = new Date(
    Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1),
  ).toISOString();
  const { count, error: errorNotice } = await admin
    .from("agent_inbox_items")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("kind", "budget_warning")
    .gte("created_at", startDoMonth);
  if (errorNotice) {


    logger.warn("[ai-response] não deu para saber se já houve aviso de orçamento neste mês", {
      organization_id: orgId,
      causa: errorNotice.message,
    });
  }

  const verdict = decidirOrcamento({
    modo: status.enforcement_mode,
    tetoCents: status.monthly_limit_cents,
    gastoCents: status.current_month_consumed_cents,
    efetivoEm:
      status.enforcement_effective_at === null ? null : new Date(status.enforcement_effective_at),
    agora: new Date(),

    // diagnosis and guardrail) — named so that the exemption is a decision …
    purpose: "agent_turn",
    chave: status.enforcement_env,
    limiarPct: status.alarm_threshold_pct,
    avisadoNesteMes: (count ?? 0) > 0,
  });



  if (verdict.acao === "seguir") {
    if (verdict.porque === "abaixo_do_limiar") await retratarItemsOfBudget(admin, orgId);
    return null;
  }

  if (verdict.acao === "avisar_e_seguir") {
    await openItemOfBudget(admin, orgId, {
      kind: "budget_warning",
      severity: "warn",
      title: AVISO_TITULO,
      body: AVISO_CORPO,
      refKind: "ai_budget",
    });
    logger.warn("[ai-response] gasto de IA passou do aviso — a resposta SEGUE", {
      organization_id: orgId,
      porque: verdict.porque,
      gasto_cents: status.current_month_consumed_cents,
      teto_cents: status.monthly_limit_cents,
    });
    return null;
  }

  await openItemOfBudget(admin, orgId, {
    kind: "budget_exceeded",
    severity: "critical",
    title: BLOQUEIO_TITULO,
    body: corpoDoBloqueio(status.current_month_consumed_cents, status.monthly_limit_cents),
    refKind: "ai_budget",
  });



  return returnToHumanByCeiling(target, {
    source: "teto_de_gasto",
    gastoCents: status.current_month_consumed_cents,
    tetoCents: status.monthly_limit_cents,
  });
}





async function vetoByCeilingPlan(
  admin: ReturnType<typeof createAdminClient>,
  target: {
    serviceBoundary?: ServiceBoundary;
    orgId: string;
    conversationId: string;
    leadId: string | null;
    origemDaChave: OrigemDaChaveLlm;
  },
  reading: { gastoCents: number; chave: BudgetStatus["enforcement_env"] },
): Promise<SkipDecision | null> {
  const { data, error } = await admin.rpc("fn_limite_do_plano", {
    p_org: target.orgId,
    p_recurso: "ia_usd_cents",
  });
  if (error) {
    logger.warn("[ai-response] teto do plano não pôde ser lido — a resposta SEGUE sem ele", {
      organization_id: target.orgId,
      causa: `${error.code ?? "sem_sqlstate"}: ${error.message}`,
    });
    return null;
  }
  const ceilingCents = typeof data === "number" ? data : null;
  const verdict = decidirTetoDoPlano({
    tetoUsdCents: ceilingCents,
    gastoUsdCents: reading.gastoCents,
    origemDaChave: target.origemDaChave,
    purpose: "agent_turn",
    chave: reading.chave,
  });
  if (verdict.acao === "seguir") return null;

  await openItemOfBudget(admin, target.orgId, {
    kind: "budget_exceeded",
    severity: "critical",
    title: TITULO_TETO_DO_PLANO,
    body: CORPO_TETO_DO_PLANO,
    refKind: "plano",
  });
  return returnToHumanByCeiling(target, {
    source: "teto_do_plano",
    gastoCents: reading.gastoCents,
    tetoCents: ceilingCents ?? 0,
  });
}





async function returnToHumanByCeiling(
  target: { serviceBoundary?: ServiceBoundary; orgId: string; conversationId: string; leadId: string | null },
  ceiling: { source: "teto_de_gasto" | "teto_do_plano"; gastoCents: number; tetoCents: number },
): Promise<SkipDecision> {
  await triggerHandoff({
    conversationId: target.conversationId,
    serviceBoundary: target.serviceBoundary,
    organizationId: target.orgId,
    reason: HANDOFF_REASON_ORCAMENTO,
    origem: "legado_teto",
    leadId: target.leadId,
    metadata: { source: ceiling.source, gasto_cents: ceiling.gastoCents, teto_cents: ceiling.tetoCents },
  });
  logger.warn("[ai-response] resposta recusada pelo teto de gasto — conversa na fila humana", {
    organization_id: target.orgId,
    conversation_id: target.conversationId,
    fonte: ceiling.source,
    gasto_cents: ceiling.gastoCents,
    teto_cents: ceiling.tetoCents,
  });
  return skip("budget_exceeded");
}





async function openItemOfBudget(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
  item: { kind: string; severity: string; title: string; body: string; refKind: "ai_budget" | "plano" },
): Promise<void> {
  const { count, error: errorOfSearch } = await admin
    .from("agent_inbox_items")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("kind", item.kind)

    .eq("ref_kind", item.refKind)
    .eq("status", "open");
  if (errorOfSearch) {
    logger.warn("[ai-response] dedupe do item de orçamento falhou — item não aberto", {
      organization_id: orgId,
      kind: item.kind,
      causa: errorOfSearch.message,
    });
    return;
  }
  if ((count ?? 0) > 0) return;

  const { error } = await admin.from("agent_inbox_items").insert({
    organization_id: orgId,
    kind: item.kind,
    severity: item.severity,
    title: item.title,
    body: item.body,
    ref_kind: item.refKind,
    ref_id: orgId,
  });
  if (error) {


    const alreadyEstavaOpen = error.code === "23505";
    logger.warn(
      alreadyEstavaOpen
        ? "[ai-response] item de orçamento já estava aberto — segunda linha recusada"
        : "[ai-response] item de orçamento não pôde ser aberto na Central",
      {
        organization_id: orgId,
        kind: item.kind,
        causa: error.message,
      },
    );
  }
}


async function retratarItemsOfBudget(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
): Promise<void> {
  const { error } = await admin
    .from("agent_inbox_items")
    .update({ status: "resolved" })
    .eq("organization_id", orgId)
    .eq("status", "open")
    .in("kind", ["budget_exceeded", "budget_warning"])

    .or("ref_kind.is.null,ref_kind.eq.ai_budget");
  if (error) {
    logger.warn("[ai-response] retrato dos itens de orçamento falhou", {
      organization_id: orgId,
      causa: error.message,
    });
  }
}




interface BuildContextInput {
  organizationId: string;
  conversationId: string;
  messageId: string;
}

async function buildContext(input: BuildContextInput): Promise<GuardDecision> {
  const admin = createAdminClient();



  const { data: candidates } = await admin
    .from("ai_agents")
    .select(
      "id, organization_id, model, system_prompt, config, guardrails, active_kb_version_id, is_active, is_default, kind, published_version_id, archived_at, paused_at",
    )
    .eq("organization_id", input.organizationId)
    .eq("is_active", true)
    .is("archived_at", null)
    .order("is_default", { ascending: false })
    .order("created_at", { ascending: true });

  const agent = (candidates ?? []).find(precisaRecuperarLegado) ?? null;
  if (!agent) return skip("agent_inactive_or_missing");



  const { data: conv, error: convErr } = await admin
    .from("conversations")
    .select(
      "id, organization_id, contact_id, channel_session_id, last_inbound_at, bot_silenced_until, last_handoff_at, assignee_kind, metadata, contacts:contact_id(id, name, display_name, locale, is_blocked, is_personal, force_human, ai_opt_out)",
    )
    .eq("id", input.conversationId)
    .eq("organization_id", input.organizationId)
    .maybeSingle();

  if (convErr) return skip("conversation_not_found", convErr.message);
  if (!conv) return skip("conversation_not_found");

  type ConvRow = {
    id: string;
    organization_id: string;
    contact_id: string;
    channel_session_id: string;
    last_inbound_at: string | null;
    bot_silenced_until: string | null;
    last_handoff_at: string | null;
    assignee_kind: string | null;

    metadata: unknown;
    contacts: {
      id: string;
      name: string | null;
      display_name: string | null;
      locale: string | null;
      is_blocked: boolean;

      is_personal: boolean;
      force_human: boolean;

      ai_opt_out: boolean;
    } | null;
  };
  const c = conv as unknown as ConvRow;
  if (!c.contacts) return skip("conversation_not_found", "contact join missing");
  if (c.contacts.is_blocked) return skip("contact_blocked");
  if (c.contacts.is_personal === true) return skip("contact_personal");
  if (c.contacts.force_human) return skip("force_human");


  if (c.contacts.ai_opt_out) return skip("ai_opt_out");


  if (donoHumanoVetaIA({ assigneeKind: c.assignee_kind, iaComDono: lerModoIaComDono(c.metadata) })) {
    return skip("assigned_to_human");
  }



  try {
    const elegib = await decidirElegibilidadeDaConversaViaSupabase(admin, {
      organizationId: input.organizationId,
      conversationId: input.conversationId,
      agora: new Date(),
      ttlMs: ttlDaAutorizacaoMs(process.env),
    });
    if (elegib !== null && !elegib.permite) {
      return skip("nao_elegivel_para_ia", elegib.motivo);
    }
  } catch (err) {
    return skip(
      "nao_elegivel_para_ia",
      `elegibilidade indeterminada: ${err instanceof Error ? err.message.slice(0, 120) : "erro"}`,
    );
  }


  if (c.last_inbound_at) {
    const age = Date.now() - new Date(c.last_inbound_at).getTime();
    if (age > WINDOW_24_H_MS) return skip("window_24h_expired");
  }

  if (silencioVigente(c.bot_silenced_until, new Date()).vigente) {
    return skip("silenced_post_handoff");
  }

  if (c.last_handoff_at) {
    const since = Date.now() - new Date(c.last_handoff_at).getTime();
    if (since < HANDOFF_RECENT_GUARD_MS) return skip("handoff_recent");
  }


  const { data: msg, error: msgErr } = await admin
    .from("messages")
    .select("id, body, direction, organization_id")
    .eq("id", input.messageId)
    .eq("organization_id", input.organizationId)
    .maybeSingle();
  if (msgErr) return skip("conversation_not_found", msgErr.message);
  if (!msg) return skip("conversation_not_found", "message not found");
  if (msg.direction !== "inbound") return skip("duplicate_outbound");
  const inbound_body = (msg.body ?? "").trim();
  if (!inbound_body) return skip("empty_inbound_body");


  for (const candidate of candidates ?? []) {
    if (precisaRecuperarLegado(candidate))
      await recordLegacyNotice(admin, input.organizationId, candidate.id, "sem_versao");
  }


  const { data: published } = await admin
    .from("ai_agents")
    .select("id")
    .eq("organization_id", input.organizationId)
    .not("published_version_id", "is", null)
    .is("archived_at", null)
    .limit(1)
    .maybeSingle();
  if (published) return skip("engine_owns_reply");







  const { data: recents } = await admin
    .from("messages")
    .select("id, body, direction, created_at")
    .eq("organization_id", input.organizationId)
    .eq("conversation_id", input.conversationId)
    .order("created_at", { ascending: false })
    .limit(RECENT_MESSAGES_LIMIT);
  const recent_messages: RecentMessage[] = ((recents ?? []) as RecentMessage[]).slice().reverse();


  const retrieved_chunks = elegivelParaWorkerLegado(agent)
    ? await retrieveContext({
        organizationId: input.organizationId,
        kbVersionId: agent.active_kb_version_id ?? null,
        query: inbound_body,
      })
    : [];

  return {
    kind: "proceed",
    context: {
      organization_id: input.organizationId,
      conversation_id: input.conversationId,
      contact_id: c.contact_id,
      channel_session_id: c.channel_session_id,
      message_id: input.messageId,
      inbound_body,
      recent_messages,
      agent: {
        kind: agent.kind,


        paused_at: agent.paused_at,
        id: agent.id,


        model: agent.model,
        system_prompt: agent.system_prompt,
        config: (agent.config as Record<string, unknown>) ?? {},
        guardrails: (agent.guardrails as Record<string, unknown>) ?? {},
        active_kb_version_id: agent.active_kb_version_id,
      },
      contact: {
        id: c.contacts.id,
        name: c.contacts.name,
        display_name: c.contacts.display_name,
        locale: c.contacts.locale,
      },
      retrieved_chunks,
    },
  };
}

function skip(reason: SkipDecision["reason"], detail?: string): SkipDecision {
  return { kind: "skip", reason, detail };
}

/**
 * Best-effort lookup of the most recent lead linked to a contact, used by
 * the handoff orchestrator for stage gating (G4) + timeline activity.
 */
async function resolveLeadId(organizationId: string, contactId: string): Promise<string | null> {
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from("crm_leads")
      .select("id, organization_id, contact_id, created_at")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!data) return null;
    return (data as { id: string }).id;
  } catch (err) {
    logger.warn("[ai-response-worker] resolveLeadId failed", {
      organization_id: organizationId,
      contact_id: contactId,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

interface RetrieveInput {
  organizationId: string;

  kbVersionId: string | null;
  query: string;
}





async function retrieveContext(input: RetrieveInput): Promise<RagHit[]> {
  const admin = createAdminClient();

  const { data: sourcesRows } = await admin
    .from("ai_knowledge_sources")
    .select("id")
    .eq("organization_id", input.organizationId)
    .eq("is_active", true)
    .eq("status", "ready")
    .not("active_kb_version_id", "is", null);
  const sources = ((sourcesRows ?? []) as Array<{ id: string }>).map((f) => f.id);

  if (sources.length === 0 && !input.kbVersionId) return [];

  let embedding: number[];
  let template: string;
  try {
    const { embedding: e, model } = await embedText(input.query, {
      organizationId: input.organizationId,
      ponto: "embedding_consultar",
    });
    embedding = e;
    template = model;
  } catch (err) {
    logger.warn("[ai-response-worker] embed falhou; segue sem RAG", {
      error: err instanceof Error ? err.message : String(err),
      organization_id: input.organizationId,
    });
    return [];
  }

  const { data, error } =
    sources.length > 0
      ? await admin.rpc(
          "fn_buscar_trechos_das_fontes" as never,
          {
            p_organization_id: input.organizationId,
            p_source_ids: sources as unknown as string,
            p_embedding: embedding as unknown as string,
            p_k: RAG_TOP_K,
            p_threshold: RAG_THRESHOLD,
            p_embedding_model: template,
          } as never,
        )
      : template === MODELO_DE_EMBEDDING_DO_GOOGLE
        ?
          { data: [], error: null }
        : await admin.rpc(
          "retrieve_top_k_chunks" as never,
          {
            p_organization_id: input.organizationId,
            p_kb_version_id: input.kbVersionId,
            p_embedding: embedding as unknown as string,
            p_k: RAG_TOP_K,
            p_threshold: RAG_THRESHOLD,
          } as never,
        );

  if (error) {
    logger.warn("[ai-response-worker] busca de trechos falhou", {
      error: error.message,
      organization_id: input.organizationId,
    });
    return [];
  }
  type RpcRow = {
    chunk_id: string;
    knowledge_source_id: string;
    content: string;
    similarity: number;
    metadata: Record<string, unknown> | null;
  };
  return ((data ?? []) as RpcRow[]).map((r) => ({
    chunk_id: r.chunk_id,
    knowledge_source_id: r.knowledge_source_id,
    content: r.content,
    similarity: r.similarity,
    metadata: r.metadata ?? {},
  }));
}




async function invokeBot(ctx: BotContext, model: LanguageModel): Promise<BotResponse> {
  const renderedSystem = renderSystemPrompt(ctx.agent.system_prompt, ctx);
  const cfg = gatewayConfig();
  const headers = cfg ? gatewayHeaders({ organizationId: ctx.organization_id }) : undefined;



  const messages = ctx.recent_messages
    .filter((m) => (m.body ?? "").trim().length)
    .map((m) => ({
      role: m.direction === "inbound" ? ("user" as const) : ("assistant" as const),
      content: (m.body ?? "").trim(),
    }));
  const last = messages[messages.length - 1];
  if (!last || last.role !== "user" || last.content !== ctx.inbound_body) {
    messages.push({ role: "user", content: ctx.inbound_body });
  }

  const start = Date.now();
  const result = await generateText({
    model,
    system: renderedSystem,
    messages,
    headers,
  });
  const latency = Date.now() - start;

  const usage = result.usage as
    | {
        inputTokens?: number;
        outputTokens?: number;
        promptTokens?: number;
        completionTokens?: number;
      }
    | undefined;
  const promptTokens = usage?.inputTokens ?? usage?.promptTokens ?? 0;
  const completionTokens = usage?.outputTokens ?? usage?.completionTokens ?? 0;

  const citations: Citation[] = ctx.retrieved_chunks.map((c) => ({
    chunk_id: c.chunk_id,
    knowledge_source_id: c.knowledge_source_id,
    similarity: c.similarity,
    preview: c.content.slice(0, 200),
  }));

  return {
    text: result.text,
    finish_reason: String(result.finishReason ?? "unknown"),
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    latency_ms: latency,
    citations,
  };
}



function postProcess(text: string): { text: string; flags: string[] } {
  const trimmed = text.trim();

  const capped = trimmed.length > 3500 ? `${trimmed.slice(0, 3500).trimEnd()}…` : trimmed;
  return { text: capped, flags: [] };
}



interface PersistOptions {

  skipDispatch?: boolean;

  handoffReason?: string;
}

async function persistAndDispatch(
  ctx: BotContext,
  response: BotResponse,
  endText: string,
  options: PersistOptions = {},
): Promise<{ outbound_message_id: string }> {
  const admin = createAdminClient();

  const insertRow = {
    organization_id: ctx.organization_id,
    conversation_id: ctx.conversation_id,
    channel_session_id: ctx.channel_session_id,
    contact_id: ctx.contact_id,
    type: "text",
    direction: "outbound" as const,
    status: "sending",
    body: endText,
    sent_via: "ai" as const,
    sent_at: new Date().toISOString(),
    metadata: {
      ai_generated: true,
      agent_id: ctx.agent.id,
      kb_version_id: ctx.agent.active_kb_version_id,
      finish_reason: response.finish_reason,
      citations: response.citations,
      ...(options.skipDispatch ? { handoff_blocked: true } : {}),
      ...(options.handoffReason ? { handoff_reason: options.handoffReason } : {}),
    },
  };

  await assertServiceBoundarySupabase(admin, ctx.serviceBoundary ?? null);
  const { data: inserted, error } = await admin
    .from("messages")
    .insert(insertRow)
    .select("id")
    .single();

  if (error || !inserted) {
    throw new Error(`outbound_insert_failed: ${error?.message ?? "no row returned"}`);
  }



  if (!options.skipDispatch) {
    const { error: emitErr } = await admin.rpc(
      "emit_event" as never,
      {
        p_event_type: "message.send_requested",
        p_entity_kind: "message",
        p_entity_id: inserted.id,
        p_payload: {
          message_id: inserted.id,
          conversation_id: ctx.conversation_id,
          ai_generated: true,
        },
        p_metadata: { source: "ai-response-worker" },
        p_organization_id: ctx.organization_id,
      } as never,
    );
    if (emitErr) {
      logger.warn("[ai-response-worker] message.send_requested emit failed", {
        error: emitErr.message,
        message_id: inserted.id,
      });
    }
  }


  void admin
    .rpc(
      "emit_event" as never,
      {
        p_event_type: "ai.responded",
        p_entity_kind: "message",
        p_entity_id: inserted.id,
        p_payload: {
          message_id: inserted.id,
          conversation_id: ctx.conversation_id,
          agent_id: ctx.agent.id,
          confidence: response.citations[0] ? response.citations[0].similarity : null,
          citations: response.citations,
        },
        p_metadata: { source: "ai-response-worker" },
        p_organization_id: ctx.organization_id,
      } as never,
    )
    .then(({ error: e }: { error: { message: string } | null }) => {
      if (e) {
        logger.warn("[ai-response-worker] ai.responded emit failed", {
          error: e.message,
          message_id: inserted.id,
        });
      }
    });

  return { outbound_message_id: inserted.id };
}
