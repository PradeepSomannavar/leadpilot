import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET    /api/v1/ai/agents/:id  — fetch um agent (manager+)
 * PATCH  /api/v1/ai/agents/:id  — atualiza campos (admin) …
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  CODIGO_NOME_DE_AGENTE_EM_USO,
  NOME_DE_AGENTE_EM_USO,
  ehNomeDeAgenteRepetido,
} from "@/lib/ai/agents/nome-repetido";
import { traduzir } from "@/lib/i18n/dicionario";
import {
  agentPatchSchema,
  AGENT_CONFIG_DEFAULTS,
  type AgentConfig,
} from "@/lib/ai/guardrails-schema";

export const dynamic = "force-dynamic";

const AGENT_COLUMNS =
  "id, organization_id, name, description, model, system_prompt, is_active, is_default, kind, channel, priority, published_version_id, paused_at, operation_mode, operation_revision, archived_at, config, guardrails, active_kb_version_id, created_at, updated_at";

type RouteCtx = { params: Promise<{ id: string }> };

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET

export async function GET(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;

  if (!UUID_RX.test(id)) {
    return fail("invalid_request", "invalid id.", 400, { requestId });
  }

  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "ai_agents",
    role: "manager",
    scope: "config:read",
    tokenRole: "admin",
  });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.idioma ?? "en");
  const { organizationId, supabase } = authz;

  const { data, error } = await supabase
    .from("ai_agents")
    .select(AGENT_COLUMNS)
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) {
    return fail("internal_error", "Error fetching agent.", 500, { requestId });
  }
  if (!data) {
    return fail("not_found", t("Agent not found."), 404, { requestId });
  }

  return ok(data, { requestId });
}

// PATCH

export async function PATCH(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  if (!UUID_RX.test(id)) {
    return fail("invalid_request", "invalid id.", 400, { requestId });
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

  const writeLimit = await tetoDeEscritaDoToken(authz, "ai_agents", requestId);
  if (writeLimit) return writeLimit;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }

  // Extract priority (mcp_agent-only) before strict-schema parse so we don't
  // reject as unknown key. Validate range manually.
  let priorityPatch: number | null = null;
  if (rawBody !== null && typeof rawBody === "object" && "priority" in rawBody) {
    const p = (rawBody as { priority?: unknown }).priority;
    if (
      typeof p !== "number" ||
      !Number.isInteger(p) ||
      p < 0 ||
      p > 1000
    ) {
      return fail("validation_failed", t("Invalid priority (0..1000)."), 422, { requestId });
    }
    priorityPatch = p;
    delete (rawBody as Record<string, unknown>).priority;
  }

  const parsed = agentPatchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const patch = parsed.data;
  const admin = createAdminClient();

  // Load the current agent (explicitly filtering by organization — service role bypasses RLS).
  const { data: existing, error: loadErr } = await admin
    .from("ai_agents")
    .select(AGENT_COLUMNS)
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (loadErr) {
    return fail("internal_error", "Error loading agent.", 500, { requestId });
  }
  if (!existing) {
    return fail("not_found", t("Agent not found."), 404, { requestId });
  }

  // `system_prompt` and `model` exist in BOTH tables. When there is a published
  // version, it is the version the engine reads (`agent-config.ts:123`) — writing to …
  const VERSION_CONTENT = ["system_prompt", "model"] as const;
  if (existing.published_version_id != null && existing.channel !== "voice") {
    const blockedFields = VERSION_CONTENT.filter((field) => patch[field] !== undefined);
    if (blockedFields.length > 0) {
      return fail(
        "state_conflict",
        `This agent has a published version, and that's the one support runs. A content change (${blockedFields.join(", ")}) = a new draft version; publish it. Edit it in the Model tab of the version editor.`,
        409,
        {
          requestId,
          details: { campos: blockedFields, published_version_id: existing.published_version_id },
        },
      );
    }
  }

  // Build the UPDATE payload. For `config`, merge while preserving defaults.
  const update: Record<string, unknown> = {};

  if (patch.operation_mode !== undefined) update.operation_mode = patch.operation_mode;
  if (patch.paused_at !== undefined) update.paused_at = patch.paused_at;
  if (patch.name !== undefined) update.name = patch.name;
  if (patch.description !== undefined) update.description = patch.description;
  if (patch.is_active !== undefined) update.is_active = patch.is_active;
  if (patch.model !== undefined) update.model = patch.model;
  if (patch.system_prompt !== undefined) update.system_prompt = patch.system_prompt;
  if (patch.guardrails !== undefined) update.guardrails = patch.guardrails;

  if (priorityPatch !== null) update.priority = priorityPatch;

  if (patch.config !== undefined) {
    const currentConfigRaw = (existing.config ?? {}) as Record<string, unknown>;
    const merged: AgentConfig = {
      ...AGENT_CONFIG_DEFAULTS,
      ...currentConfigRaw,
      ...patch.config,
    } as AgentConfig;
    update.config = merged;
  }

  if (Object.keys(update).length === 0) {
    return ok(existing, { requestId });
  }

  const { data: updated, error: updErr } = await admin
    .from("ai_agents")
    .update(update)
    .eq("id", id)
    .eq("organization_id", organizationId)
    .select(AGENT_COLUMNS)
    .single();

  if (updErr || !updated) {
    // The SAME index as creation: renaming to a name already used by the organization
    // violates `ai_agents_name_unique` (#3952).
    if (ehNomeDeAgenteRepetido(updErr)) {
      return fail(CODIGO_NOME_DE_AGENTE_EM_USO, t(NOME_DE_AGENTE_EM_USO), 409, { requestId });
    }
    return fail("internal_error", "Error updating agent.", 500, { requestId });
  }

  // Pausing or changing the agent serving customers, by token or session,
  // leaves a trace of who did it: the TOKEN id when the call came via Bearer.
  void audit({
    action: update.paused_at ? "ai_agent.paused" : "ai_agent.updated",
    actorUserId: actor.type === "user" ? actor.id : null,
    actorApiTokenId: authz.apiTokenId ?? null,
    organizationId,
    resourceType: "ai_agent",
    resourceId: id,
    requestId,
    metadata: { fields: Object.keys(update), via: authz.via },
  });

  return ok(updated, { requestId });
}

// DELETE — soft delete (is_active=false). 409 if is_default=true.

export async function DELETE(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  if (!UUID_RX.test(id)) {
    return fail("invalid_request", "invalid id.", 400, { requestId });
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

  const writeLimit = await tetoDeEscritaDoToken(authz, "ai_agents", requestId);
  if (writeLimit) return writeLimit;
  const authUserId = actor.type === "user" ? actor.id : null;

  const admin = createAdminClient();

  const { data: existing, error: loadErr } = await admin
    .from("ai_agents")
    .select("id, is_default, is_active, kind, archived_at")
    .eq("id", id)
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (loadErr) {
    return fail("internal_error", "Error loading agent.", 500, { requestId });
  }
  if (!existing) {
    return fail("not_found", t("Agent not found."), 404, { requestId });
  }
  if (existing.is_default) {
    return fail(
      "state_conflict",
      t("You can't disable the organization's default agent."),
      409,
      { requestId },
    );
  }

  // mcp_agent: soft archive via archived_at + clear published_version_id (pauses
  // the dispatcher). Legacy rag_bot keeps the is_active=false behavior.
  const isMcp = existing.kind === "mcp_agent";
  const patch: Record<string, unknown> = isMcp
    ? { archived_at: new Date().toISOString(), published_version_id: null, is_active: false }
    : { is_active: false };

  const { error: updErr } = await admin
    .from("ai_agents")
    .update(patch)
    .eq("id", id)
    .eq("organization_id", organizationId);

  if (updErr) {
    return fail("internal_error", "Error deactivating agent.", 500, { requestId });
  }

  void audit({
    action: "ai_agent.archived",
    actorUserId: authUserId,
    actorApiTokenId: authz.apiTokenId ?? null,
    organizationId: organizationId,
    resourceType: "ai_agent",
    resourceId: id,
    requestId,
    metadata: { kind: existing.kind },
  });

  return ok({ id, archived: isMcp, is_active: false }, { requestId });
}
