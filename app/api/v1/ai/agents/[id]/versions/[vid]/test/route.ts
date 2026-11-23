import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/ai/agents/:id/versions/:vid/test (admin) */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  testRunSchema,
  LIMITE_DO_HISTORICO_EM_MENSAGENS,
  LIMITE_DO_HISTORICO_EM_CARACTERES,
} from "@/lib/ai/agents/validation";
import { perguntaDoTeste, respostaDoTeste } from "@/lib/ai/agents/texto-do-teste";
import { avaliarRespostaDeTeste } from "@/lib/ai/agents/avaliar-resposta-de-teste";
import { ehFalhaDoBanco } from "@/lib/ai/agents/falha-do-banco";
import { testAgentVersion } from "@/lib/agent-engine/agent/sandbox";
import { codigo } from "@/lib/agent-engine/agent/recibo-do-traco";
import { requestTurnDeps } from "@/lib/agent-engine/agent/request-deps";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { LlmConteudoBloqueadoError } from "@/lib/agent-engine/edge/llm/conteudo-bloqueado";

export const dynamic = "force-dynamic";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The message shown when the failure is from the PROVIDER (rejected key, model
 * outside `enabled_models`, quota, own endpoint without a key) — or when …
 */
const GENERIC_MESSAGE =
  "We couldn't run the test. Check the agent's model, credential and materials.";

/**
 * Wire code for a database failure. Declared in `lib/api/errors.ts`: `fail()`
 * accepts any string, so it is only a contract if it is in the list.
 */
const DATABASE_FAILURE_CODE = "preview_banco_indisponivel";

/**
 * The message for when the database did not respond. It must CONTRADICT the
 * generic guidance ("not the model or credential"), or readers repeat what they …
 */
const DATABASE_FAILURE_MESSAGE =
  "We couldn't run the test: the database didn't respond (unavailable or timed out). The agent's model and credential have nothing to do with this failure — try again in a moment. The exact reason is in the app log, under [ai.test].";

type Ctx = { params: Promise<{ id: string; vid: string }> };

/** Closes the run row — and REPORTS if it cannot. */
async function updateRun(
  admin: ReturnType<typeof createAdminClient>,
  organizationId: string,
  runId: string,
  requestId: string,
  fields: Record<string, unknown>,
): Promise<void> {
  const { error } = await admin
    .from("ai_agent_runs")
    .update(fields)
    .eq("organization_id", organizationId)
    .eq("id", runId);
  if (error) {
    logger.error("[ai.test] não foi possível fechar a linha do teste", {
      request_id: requestId,
      run_id: runId,
      organization_id: organizationId,
      status_pretendido: fields.status,
      error: error.message,
    });
  }
}

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id, vid } = await ctx.params;
  if (!UUID_RX.test(id) || !UUID_RX.test(vid)) {
    return fail("invalid_request", "invalid ids.", 400, { requestId });
  }

  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "ai_agents",
    role: "admin",
    scope: "config:write",
    tokenRole: "admin",
  });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.idioma ?? "en");
  const { organizationId, actor } = authz;

  const writeLimit = await tetoDeEscritaDoToken(authz, "ai_agents_test", requestId);
  if (writeLimit) return writeLimit;
  const authUserId = actor.type === "user" ? actor.id : null;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }
  /**
   * #4424 — test history is rejected BEFORE any work, with a readable message
   * and 400 (the body is semantically wrong, not malformed in …
   */
  const requestedHistory = (raw as { history?: unknown } | null)?.history;
  if (Array.isArray(requestedHistory)) {
    const characterCount = requestedHistory.reduce<number>((total, m) => {
      const messageBody =
        m && typeof m === "object" && "body" in m && typeof m.body === "string"
          ? m.body.trim().length
          : 0;
      return total + messageBody;
    }, 0);
    if (
      requestedHistory.length > LIMITE_DO_HISTORICO_EM_MENSAGENS ||
      characterCount > LIMITE_DO_HISTORICO_EM_CARACTERES
    ) {
      return fail(
        "invalid_request",
        t(
          "The conversation history went over the limit: up to 30 messages and 20,000 characters. Restart the conversation to continue.",
        ),
        400,
        { requestId },
      );
    }
  }
  const parsed = testRunSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const admin = createAdminClient();

  // #2237 — this route only needs to know that the version exists (in the right
  // organization and agent) and which channel it uses.
  const { data: version } = await admin
    .from("ai_agent_versions")
    .select(
      "id, channel_session_id",
    )
    .eq("id", vid)
    .eq("organization_id", organizationId)
    .eq("agent_id", id)
    .maybeSingle();

  if (!version) return fail("not_found", t("Version not found."), 404, { requestId });

  const startedAt = new Date();

  const { data: runRow, error: runErr } = await admin
    .from("ai_agent_runs")
    .insert({
      organization_id: organizationId,
      agent_id: id,
      agent_version_id: vid,
      conversation_id: null,
      contact_id: null,
      channel_session_id: version.channel_session_id,
      inbound_message_id: null,
      outbound_message_id: null,
      status: "running",
      is_dry_run: true,
      // #4426: the QUESTION is stored when the row is created. The "Runs" tab
      // did not have this before:
      input_text: perguntaDoTeste(parsed.data.sample_message),
      started_at: startedAt.toISOString(),
    })
    .select("id")
    .single();

  if (runErr || !runRow) {
    return fail("internal_error", "Error starting test run.", 500, { requestId });
  }

  let resultPayload: Record<string, unknown>;

  try {
    const result = await testAgentVersion(getRequestPool(), requestTurnDeps(), {
      organizationId: organizationId,
      agentId: id,
      versionId: vid,
      runId: runRow.id,
      sampleMessage: parsed.data.sample_message,
      history: parsed.data.history,
      sampleContact: parsed.data.sample_contact,
      sampleTags: parsed.data.sample_tags,
      channelId: version.channel_session_id,
    });
    const finalText = result.candidates.map((c) => c.body).join("\n\n");
    // #2490 — pending media means the test FAILED, even when a candidate is available:
    const hasPendingMedia =
      result.midia.some((m) => m.falha !== undefined) ||
      // #4129 — company materials use the SAME rule: a dry run with an unprepared
      // file fails the test; it is never "approved with pending work."
      result.materiais.some((m) => m.falha !== undefined);
    resultPayload = {
      run_id: runRow.id,
      status: result.candidates.length && !hasPendingMedia ? "ok" : "blocked",
      latency_ms: Date.now() - startedAt.getTime(),
      final_text: finalText,
      tool_calls: result.proposals,
      ...result,
      // #4424 — each tool's `erro` is free text from the collector; the screen
      // receives the same closed vocabulary as the trace reader (`codigo()`).
      ferramentas: (result.ferramentas ?? []).map((f) => ({ ...f, erro: codigo(f.erro) })),
      stub: process.env.INTERNAL_AGENT_RUN_STUB === "true",
      guardrails: avaliarRespostaDeTeste(finalText, result.midia),
    };
    // ⚠️ `completed`, not `"ok"`. The column CHECK accepts
    // pending|running|completed|failed|aborted|handoff — `"ok"` is the vocabulary …
    await updateRun(admin, organizationId, runRow.id, requestId, {
      status: "completed",
      completed_at: new Date().toISOString(),
      latency_ms: Date.now() - startedAt.getTime(),
      // #4426: the final ANSWER, the SAME text the panel showed live.
      // Before, it existed only in the HTTP response body:
      output_text: respostaDoTeste(finalText),
      // `steps_count`, `tokens_in`, `tokens_out` e `cost_cents` seguem em zero
      // intentionally:
      tool_calls: JSON.parse(JSON.stringify(result.proposals)),
    });
  } catch (err) {
    // ⚠️ This `catch` used to be empty, and swallowing the error here made the
    // problem IMPOSSIBLE TO DIAGNOSE:
    const message = err instanceof Error ? err.message : String(err);
    logger.error("[ai.test] o teste do agente falhou", {
      request_id: requestId,
      run_id: runRow.id,
      agent_id: id,
      version_id: vid,
      organization_id: organizationId,
      error: message,
    });
    const isDatabaseFailure = ehFalhaDoBanco(err);
    await updateRun(admin, organizationId, runRow.id, requestId, {
      status: "failed",
      completed_at: new Date().toISOString(),
      latency_ms: Date.now() - startedAt.getTime(),
      // The stored code tells the NATURE of the failure for later diagnosis;
      error_code: isDatabaseFailure ? "preview_banco_indisponivel" : "preview_failed",
      // Stored in the row for later diagnosis. The screen NEVER reads this text:
      error_message: message.slice(0, 2000),
    });
    if (err instanceof LlmConteudoBloqueadoError) {
      // Our rejection, with its own message and no internal details — this is
      // neither a database nor credential issue, and the message explains it.
      return fail("preview_failed", err.message, 422, { requestId });
    }
    if (isDatabaseFailure) {
      // 502, not 422: there is nothing to fix in the agent configuration —
      // the dependency did not respond.
      return fail(DATABASE_FAILURE_CODE, t(DATABASE_FAILURE_MESSAGE), 502, { requestId });
    }
    return fail("preview_failed", t(GENERIC_MESSAGE), 422, { requestId });
  }

  void audit({
    action: "ai_agent.tested",
    actorUserId: authUserId,
    actorApiTokenId: authz.apiTokenId ?? null,
    organizationId: organizationId,
    resourceType: "ai_agent_version",
    resourceId: vid,
    requestId,
    metadata: { run_id: runRow.id, dry_run: true },
  });

  return ok(resultPayload, { requestId });
}
