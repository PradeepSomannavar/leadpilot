import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/ai/routers/:id/test — classifies a TEST message against the
 * router (manager+).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { ok, fail } from "@/lib/api/wrappers";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSkillsPool } from "@/lib/ai/skills/db";
import { env } from "@/lib/env";
import { llmEdgeConfigFromEnv, temIaDeSempre } from "@/lib/agent-engine/edge/llm/credentials";
import { createLogger } from "@/lib/agent-engine/obs/logger";
import { loadActiveRouter } from "@/lib/agent-engine/agent/router-config";
import { classifyIntent, type IntentVerdict } from "@/lib/agent-engine/agent/intent-classifier";
import { destinoDoVeredito, vereditoConfiavelDoRoteador } from "@/lib/agent-engine/agent/resolve-turn-agent";
import { consultarJevNoRoteador, registrarRoteadorDoJev } from "@/lib/ai/decisao/roteador";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

type RouteCtx = { params: Promise<{ id: string }> };

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const testSchema = z.object({
  message: z.string().min(1).max(4000),
});

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) {
    return fail("invalid_request", "invalid id.", 400, { requestId });
  }

  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "ai_routers",
    role: "manager",
    // The preview persists cost in llm_calls and can record the Jev execution.
    scope: "config:write",
    tokenRole: "admin",
  });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.idioma ?? "en");
  const { organizationId } = authz;

  const cap = await tetoDeEscritaDoToken(authz, "ai_routers_test", requestId);
  if (cap) return cap;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }

  const parsed = testSchema.safeParse(rawBody);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const admin = createAdminClient();
  const { data: router, error: routerErr } = await admin
    .from("ai_routers")
    .select("id, channel_session_id")
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (routerErr) {
    return fail("internal_error", "Error loading router.", 500, { requestId });
  }
  if (!router) {
    return fail("not_found", t("Router not found."), 404, { requestId });
  }

  const pool = getSkillsPool();
  const loaded = await loadActiveRouter(pool, organizationId, router.channel_session_id);
  if (!loaded || loaded.id !== id) {
    return fail(
      "state_conflict",
      t("The router needs to be active (is_active=true) to be tested."),
      409,
      { requestId },
    );
  }

  if (Array.isArray(loaded.senderRoutes) && loaded.senderRoutes.length > 0) {
    return fail("state_conflict", "This router chooses by sender. Test by sending from the authorized number on WhatsApp; a sentence typed here doesn't say where it came from.", 409, { requestId });
  }

  const llmCfg = llmEdgeConfigFromEnv(env);
  const log = createLogger();

  const jev = consultarJevNoRoteador(pool, {
    organizationId,
    mensagem: parsed.data.message,
    membros: loaded.members,
    contactId: null,
    jobId: null,
  });
  const [mode, jevState] = await Promise.all([
    jev.modo ?? Promise.resolve("comparacao"), jev.estado,
  ]);
  // The same turn rule (decision B, doc 89): without the always-on AI, the Jev doesn't
  // decide on its own even in the preview — the comparison applies, and R2.
  const independent = mode === "sob_demanda" && jevState === "decidindo" &&
    await temIaDeSempre(pool, llmCfg, organizationId, loaded.classifierProvider);
  const classify = () => classifyIntent(
    pool, llmCfg,
    { tenantId: organizationId, leadId: null, jobId: null, router: loaded, signal: parsed.data.message },
    { log },
  );
  // In the comparison, both queries run in parallel. In the independent decision,
  // the same rule as the real turn determines whether the reserve must be called.
  const comparison = independent ? null : classify();
  const jevChoice = await jev.escolha;
  const jevTrusted = vereditoConfiavelDoRoteador(loaded, jevChoice?.veredito ?? null);
  const aiConsulted = !independent || !jevTrusted;
  const verdict = comparison !== null ? await comparison : aiConsulted ? await classify() : null;
  if (jevChoice !== null) {
    await registrarRoteadorDoJev(pool, {
      organizationId,
      contactId: null,
      jobId: null,
      jev: jevChoice,
      decidiu: false,
      observacao: null,
    });
  }

  // Without a verdict, or below the minimum, production falls back to fallback/generic — and the
  // test panel can't pretend it matched (whole-branch review item 3).
  const agentFor = (v: IntentVerdict | null): string | null =>
    destinoDoVeredito(loaded, undefined, null, v).membro?.agentId ?? loaded.fallbackAgentId;
  const lookupAgentName = async (agentId: string | null): Promise<string | null> => {
    if (!agentId) return null;
    const { data: agentRow } = await admin
      .from("ai_agents")
      .select("name")
      .eq("id", agentId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    return agentRow?.name ?? null;
  };

  // The unreadable output stays "none" for the agent (the turn rule), but it isn't
  // an AI answer:
  const aiAnswered = verdict !== null && verdict.falhou !== true;
  const agentId = agentFor(verdict);
  const agentName = await lookupAgentName(agentId);
  const jevAgent = jevChoice === null ? null : agentFor(jevChoice.veredito);

  return ok(
    {
      ia_consultada: aiConsulted,
      modo_roteador: mode,
      intent_name: aiAnswered ? verdict.intentName : null,
      // `?? null`, never `?? 0`: without a verdict there was no measurement, and zero is an
      // ASSERTION ("the classifier is sure it's nothing").
      confidence: aiAnswered ? verdict.confidence : null,
      min_confidence: loaded.minConfidence,
      agent_id: agentId,
      agent_name: agentName,
      // `null` when the Jev router task is off (or the whole Jev).
      jev:
        jevState === "desligada"
          ? null
          : {
              estado: jevState,
              respondeu: jevChoice !== null,
              intent_name: jevChoice?.veredito.intentName ?? null,
              // The calibrated probability of the choice — `min_confidence` applies to it.
              confidence: jevChoice?.veredito.confidence ?? null,
              agent_id: jevAgent,
              agent_name: jevAgent === agentId ? agentName : await lookupAgentName(jevAgent),
              // In production its choice wins: deciding, answering, and with the
              // always-on AI answering too (R2).
              decide: independent ? jevTrusted : jevState === "decidindo" && jevChoice !== null && aiAnswered,
            },
    },
    { requestId },
  );
}
