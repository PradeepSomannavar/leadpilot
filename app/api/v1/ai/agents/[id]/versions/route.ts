import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  /api/v1/ai/agents/:id/versions  — list (manager+).
 * POST /api/v1/ai/agents/:id/versions  — create new draft (admin) = "Save".
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { resolveAuthDual, tokenWriteLimit } from "@/lib/api/auth-dual";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { scopeCode, scopeMessage, validateVersionScope } from "@/lib/ai/agents/scope";
import { versionCreateSchema } from "@/lib/ai/agents/validation";
import { readEnvironment } from "@/lib/installation/environment";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const VERSION_COLUMNS =
  "id, organization_id, agent_id, version_number, system_prompt, provider, model, credential_id, tool_ids, trigger_config, channel_session_id, max_steps, token_budget, cost_budget_cents, history_message_window, history_token_window, handoff_keywords, handoff_tool_enabled, handoff_legal_enabled, proposal_ai_draft_enabled, cases_enabled, split_messages, split_max_chars, followup, voice_enabled, voice_reply_mode, operator_enabled, operator_model, operator_tool_ids, status, published_at, superseded_at, created_at, created_by,pipeline_ids,knowledge_source_ids,skill_names,image_vision_enabled,provisioning_origin,inbound_debounce_ms,reply_min_interval_ms";

const VOICE_REPLY_MODE_TO_DB: Record<string, string> = {
  espelhar: "mirror",
  nunca: "never",
  quando_pede: "on_request",
  sempre: "always",
};

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Ctx = { params: Promise<{ id: string }> };

async function assertAgentInOrg(
  agentId: string,
  orgId: string,
): Promise<{ ok: true; kind: string } | { ok: false }> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("ai_agents")
    .select("id, kind, archived_at")
    .eq("id", agentId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!data || data.archived_at) return { ok: false };
  return { ok: true, kind: (data as { kind: string }).kind };
}

export async function GET(req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "invalid id.", 400, { requestId });

  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "ai_agents",
    role: "manager",
    scope: "mcp:read",
  });
  if (!authz.ok) return authz.response;
  const { organizationId, supabase } = authz;

  const { data, error } = await supabase
    .from("ai_agent_versions")
    .select(VERSION_COLUMNS)
    .eq("organization_id", organizationId)
    .eq("agent_id", id)
    .order("version_number", { ascending: false });

  if (error) return fail("internal_error", "Error listing versions.", 500, { requestId });
  return ok(data ?? [], { requestId });
}

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "invalid id.", 400, { requestId });

  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "ai_agents",
    role: "admin",
    scope: "mcp:write",
  });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.idioma ?? "en");
  const { organizationId, actor, apiTokenId } = authz;

  const writeLimit = await tokenWriteLimit(authz, "ai_agents", requestId);
  if (writeLimit) return writeLimit;

  const authUserId = actor.type === "user" ? actor.id : null;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }

  const parsed = versionCreateSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const v = parsed.data;

  const agentCheck = await assertAgentInOrg(id, organizationId);
  if (!agentCheck.ok) {
    return fail("not_found", t("Agent not found."), 404, { requestId });
  }

  const admin = createAdminClient();

  // Ordering: insert with retry on 23505 (race with unique(agent_id,version_number)).
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: maxRow } = await admin
      .from("ai_agent_versions")
      .select("version_number")
      .eq("agent_id", id)
      .eq("organization_id", organizationId)
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle();

    // ⚠️ FAIL CLOSED: `credential_id: null` means "use the installation key".
    if (v.credential_id === null && readEnvironment().chavesDeProvedor[v.provider] !== true) {
      return fail(
        "credential_required",
        `This installation has no ${v.provider} key in its environment. Add a key in AI › Credentials or choose another AI company.`,
        422,
        { requestId },
      );
    }

    // The scope points to things that EXIST in this organization.
    const scopeResult = await validateVersionScope(admin, organizationId, {
      provider: v.provider,
      pipeline_ids: v.pipeline_ids,
      knowledge_source_ids: v.knowledge_source_ids,
      skill_names: v.skill_names,
      credential_id: v.credential_id,
      channel_session_id: v.channel_session_id,
    });
    if (!scopeResult.ok) {
      return fail(scopeCode(scopeResult), scopeMessage(scopeResult), 422, { requestId });
    }

    const nextNumber = (maxRow?.version_number ?? 0) + 1;

    const { data, error } = await admin
      .from("ai_agent_versions")
      .insert({
        organization_id: organizationId,
        agent_id: id,
        version_number: nextNumber,
        system_prompt: v.system_prompt,
        provider: v.provider,
        model: v.model,
        credential_id: v.credential_id,
        tool_ids: v.tool_ids,
        trigger_config: v.trigger_config ?? undefined,
        channel_session_id: v.channel_session_id,
        max_steps: v.max_steps,
        token_budget: v.token_budget,
        cost_budget_cents: v.cost_budget_cents,
        history_message_window: v.history_message_window,
        history_token_window: v.history_token_window,
        handoff_keywords: v.handoff_keywords,
        handoff_tool_enabled: v.handoff_tool_enabled,
        handoff_legal_enabled: v.handoff_legal_enabled,
        image_vision_enabled: v.image_vision_enabled,
        proposal_ai_draft_enabled: v.proposal_ai_draft_enabled,
        cases_enabled: v.cases_enabled,
        split_messages: v.split_messages,
        split_max_chars: v.split_max_chars,
        inbound_debounce_ms: v.inbound_debounce_ms,
        reply_min_interval_ms: v.reply_min_interval_ms,
        followup: v.followup,
        voice_enabled: v.voz_enabled,
        voice_reply_mode: VOICE_REPLY_MODE_TO_DB[v.voz_quando] ?? v.voz_quando,
        // Same silent discard as the agent-creation route: the body accepts it,
        // but the INSERT used to ignore it.
        operator_enabled: v.operator_enabled,
        operator_model: v.operator_model,
        operator_tool_ids: v.operator_tool_ids,
        pipeline_ids: v.pipeline_ids,
        knowledge_source_ids: v.knowledge_source_ids,
        skill_names: v.skill_names,
        status: "draft",
        created_by: authUserId,
      })
      .select(VERSION_COLUMNS)
      .single();

    if (!error && data) {
      void audit({
        action: "ai_agent.version_created",
        actorUserId: authUserId,
        actorApiTokenId: apiTokenId ?? null,
        organizationId,
        resourceType: "ai_agent_version",
        resourceId: data.id,
        requestId,
        metadata: { agent_id: id, version_number: nextNumber },
      });
      return ok(data, { status: 201, requestId });
    }
    if (error?.code !== "23505") {
      return fail("internal_error", "Error creating version.", 500, { requestId });
    }
  }

  return fail("internal_error", "Versioning conflict — try again.", 500, { requestId });
}
