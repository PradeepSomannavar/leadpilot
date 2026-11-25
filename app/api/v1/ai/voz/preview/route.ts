import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/ai/voz/preview — synthesizes a short sentence with the chosen voice
 * and returns the audio inline (base64), for the screen to play before saving.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { loadEnv } from "@/lib/agent-engine/env";
import { LlmNotConfiguredError, resolveOrgLlmConfig } from "@/lib/agent-engine/edge/llm/credentials";
import {
  aplicarOrcamento,
  LlmBudgetExceededError,
  llmEdgeConfigFromEnv,
} from "@/lib/agent-engine/edge/llm/run-model-call";
import { registrarCustoDeVoz } from "@/lib/agent-engine/edge/crm/send-voice";
import { chaveDeOrcamentoDaInstalacao } from "@/lib/instalacao/comportamento";
import { sintetizarVoz } from "@/lib/ai/voz/sintetizar";
import { ErroDoProvedorDeVoz } from "@/lib/ai/voz/erro-do-provedor";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const DEFAULT_PHRASE =
  "Hi! This is a preview of how your agent will sound when replying with audio.";
const DEFAULT_MODEL = "eleven_multilingual_v2";

// The budget limits the month's SPEND; the rate limit limits the PACE.
const PER_ORG_CAP = 10;
const WINDOW_SECONDS = 60;

const bodySchema = z.object({
  voice_id: z.string().trim().min(1).max(200),
  model_id: z.string().trim().min(1).max(200).optional(),
  texto: z.string().trim().min(1).max(280).optional(),
});

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "ai_providers" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { org } = authz;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_body", t("invalid body"), 422, { requestId, details: parsed.error.issues });
  }

  const limit = await checkRateLimit(`voz-preview:${org.orgId}`, PER_ORG_CAP, WINDOW_SECONDS);
  if (!limit.allowed) {
    return fail(
      "rate_limited",
      t("Too many previews in a row. Wait a minute and try again."),
      429,
      { requestId, headers: { "Retry-After": String(WINDOW_SECONDS) } },
    );
  }

  const modelId = parsed.data.model_id ?? DEFAULT_MODEL;

  // The SAME resolution and the SAME cap as the agent's voice (`resolverVozDoTurno`):
  // an active, validated credential of the SESSION's organization, and the seam gate.
  let apiKey: string;
  try {
    const cfg = llmEdgeConfigFromEnv(loadEnv());
    const pool = getRequestPool();
    const elevenlabs = await resolveOrgLlmConfig(pool, cfg, org.orgId, { provider: "elevenlabs" });
    await aplicarOrcamento({
      db: pool,
      organizationId: org.orgId,
      orcamentoDaConfig: elevenlabs.orcamento,
      orcamentoIndisponivelPorque: elevenlabs.orcamentoIndisponivelPorque,
      chave: chaveDeOrcamentoDaInstalacao(cfg.budgetEnforcement ?? "on"),
      origemDaChave: elevenlabs.origemDaChave,
      purpose: "sintese_de_voz",
      provider: "elevenlabs",
      model: modelId,
      origem: "fixo_do_produto",
      input: { tenantId: org.orgId, leadId: null, jobId: null, agentId: null },
    });
    apiKey = elevenlabs.apiKey;
  } catch (err) {
    if (err instanceof LlmNotConfiguredError) {
      return fail(
        "credential_required",
        t("Add and validate an ElevenLabs key in AI Agent → Credentials before listening to the preview."),
        422,
        { requestId },
      );
    }
    if (err instanceof LlmBudgetExceededError) {
      return fail(
        "budget_exceeded",
        t("This month's AI budget has run out, so the preview wasn't generated. Adjust the limit in AI Usage › Budget."),
        402,
        { requestId },
      );
    }
    return fail("internal_error", t("Failed to read the ElevenLabs credential."), 500, { requestId });
  }

  try {
    const { audio, mimeType, caracteres: characters } = await sintetizarVoz({
      apiKey,
      voiceId: parsed.data.voice_id,
      modelId,
      texto: parsed.data.texto ?? DEFAULT_PHRASE,
    });
    registrarCustoDeVoz({
      supabase: createAdminClient(),
      organizationId: org.orgId,
      jobId: null,
      caracteres: characters,
      modelId,
    });
    return ok(
      { audioBase64: audio.toString("base64"), mimeType },
      { requestId },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // The provider's refusal about the VOICE (an id that doesn't exist in the account, a voice
    // removed, a key without access to it) reaches the screen with its reason:
    if (err instanceof ErroDoProvedorDeVoz && err.mensagemDoProvedor) {
      return fail(
        "synthesis_failed",
        `${t("The provider rejected this voice:")} ${err.mensagemDoProvedor}`,
        502,
        {
          requestId,
          details: { error: msg.slice(0, 200), statusDoProvedor: err.status, erroDoProvedor: err.mensagemDoProvedor },
        },
      );
    }
    // `synthesis_401` = invalid key/voice; anything else = provider down —
    // in both cases the screen shows "couldn't generate the preview", never a …
    return fail("synthesis_failed", t("Couldn't generate the preview right now. Try again."), 502, {
      requestId,
      details: { error: msg.slice(0, 200) },
    });
  }
}
