"use server";
/** Server actions for the agent editor (Spec 12 §3 / S-13.11). */
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { codigoDoEscopo, mensagemDoEscopo, validarEscopoDaVersao } from "@/lib/ai/agents/escopo";
import {
  CODIGO_NOME_DE_AGENTE_EM_USO,
  NOME_DE_AGENTE_EM_USO,
  RASCUNHO_SALVO_NOME_NAO_MUDOU,
  ehNomeDeAgenteRepetido,
} from "@/lib/ai/agents/nome-repetido";
import {
  agentMcpCreateSchema,
  agentMcpPatchSchema,
  PUBLISH_ERROR_CODES,
  versionCreateSchema,
  versionPatchSchema,
} from "@/lib/ai/agents/validation";
import { publishAgentVersion } from "@/lib/ai/agents/publish";
import { escolherVersoesDaTela } from "@/lib/ai/agents/versoes-da-tela";
import { toolIdAceito } from "@/lib/mcp/servidor-externo/ids";
import { VALID_TOOL_IDS } from "@/lib/mcp/tools";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const VERSION_COLUMNS =
  "id, organization_id, agent_id, version_number, system_prompt, provider, model, credential_id, tool_ids, trigger_config, channel_session_id, max_steps, token_budget, cost_budget_cents, history_message_window, history_token_window, handoff_keywords, handoff_tool_enabled, handoff_legal_enabled, proposal_ai_draft_enabled, cases_enabled, split_messages, split_max_chars, followup, voz_enabled, voz_quando, operator_enabled, operator_model, operator_tool_ids, status, published_at, superseded_at, created_at, created_by,pipeline_ids,knowledge_source_ids,skill_names,image_vision_enabled,provisioning_origin,inbound_debounce_ms,reply_min_interval_ms";

type ActionResult<T = void> =
  | { ok: true; data?: T }
  | { ok: false; error: string; message?: string; details?: unknown };

async function ensureAdmin() {
  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false as const, error: "unauthenticated" };
  const activeOrg = await resolveActiveOrg(authUser);
  if (!activeOrg) return { ok: false as const, error: "forbidden_tenant" };
  if (ROLE_RANK[activeOrg.role] < ROLE_RANK.admin) {
    return { ok: false as const, error: "forbidden_role" };
  }
  return { ok: true as const, authUser, activeOrg };
}

// saveAgentDraftAction

/** Writes the registry columns into `ai_agents` — and only when one of them changed. */
async function saveAgentRegistry(
  admin: ReturnType<typeof createAdminClient>,
  args: {
    agentId: string;
    orgId: string;
    actorUserId: string;
    requestId: string;
    atual: { name?: unknown; description?: unknown; priority?: unknown };
    pedido: { name?: string; description?: string | null; priority?: number };
  },
): Promise<{ erro: string; doBanco: unknown } | { mudou: string[] }> {
  const patch: Record<string, unknown> = {};
  for (const field of ["name", "description", "priority"] as const) {
    const newValue = args.pedido[field];
    if (newValue === undefined) continue;
    if ((args.atual[field] ?? null) === (newValue ?? null)) continue;
    patch[field] = newValue ?? null;
  }
  if (Object.keys(patch).length === 0) return { mudou: [] };

    // Service role bypasses RLS: filtering by organization is manual and mandatory.
  const { error } = await admin
    .from("ai_agents")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", args.agentId)
    .eq("organization_id", args.orgId);
  if (error) return { erro: error.message, doBanco: error };

  void audit({
    action: "ai_agent.updated",
    actorUserId: args.actorUserId,
    organizationId: args.orgId,
    resourceType: "ai_agent",
    resourceId: args.agentId,
    requestId: args.requestId,
    metadata: { fields: Object.keys(patch) },
  });
  return { mudou: Object.keys(patch) };
}

export async function saveAgentDraftAction(
  agentId: string,
  payload: unknown,
    /**
   * Name, description and preference order — the three columns that live in
   * `ai_agents` and that `ai_agent_versions` does NOT have.
   */
  registry?: unknown,
): Promise<ActionResult<{ version_id: string; version_number: number }>> {
  if (!UUID_RX.test(agentId)) return { ok: false, error: "invalid_request" };
  const guard = await ensureAdmin();
  if (!guard.ok) return guard;
  const { authUser, activeOrg } = guard;

  const parsed = versionCreateSchema.safeParse(payload);
  if (!parsed.success) {
    return {
      ok: false,
      error: "validation_failed",
      details: parsed.error.flatten(),
    };
  }
    // Validated BEFORE any write, together with the rest. If the registry were
  // checked afterwards, an invalid order would return an error with the version already …
    // checked afterwards, an invalid order would return an error with the version already …
  const parsedRegistry =
    registry === undefined ? null : agentMcpPatchSchema.safeParse(registry);
  if (parsedRegistry && !parsedRegistry.success) {
    return { ok: false, error: "validation_failed", details: parsedRegistry.error.flatten() };
  }

  const v = parsed.data;
  const requestId = randomUUID();
  const admin = createAdminClient();

    // Sanity: does the agent exist and belong to the org? Is it not archived?
  const { data: agent } = await admin
    .from("ai_agents")
    .select("id, kind, archived_at, name, description, priority, published_version_id")
    .eq("id", agentId)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  if (!agent) return { ok: false, error: "not_found" };
  if (agent.archived_at) return { ok: false, error: "agent_archived" };

    // The scope points at things that EXIST in this organization. Marking a
  // deleted material (or one from another organization) produces a configuration
    // deleted material (or one from another organization) produces a configuration
  const escopo = await validarEscopoDaVersao(admin, activeOrg.orgId, {
    provider: v.provider,
    pipeline_ids: v.pipeline_ids,
    knowledge_source_ids: v.knowledge_source_ids,
    skill_names: v.skill_names,
    credential_id: v.credential_id,
    channel_session_id: v.channel_session_id,
  });
  if (!escopo.ok) {
    return { ok: false, error: codigoDoEscopo(escopo), message: mensagemDoEscopo(escopo) };
  }

    // WHICH draft this write lands in — by the SAME rule the screen uses to
  // decide which version to open (`escolherVersoesDaTela`, called in `page.tsx`). …
    // decide which version to open (`escolherVersoesDaTela`, called in `page.tsx`). …
  const { data: versions } = await admin
    .from("ai_agent_versions")
    .select("id, version_number, status")
    .eq("organization_id", activeOrg.orgId)
    .eq("agent_id", agentId)
    .order("version_number", { ascending: false });

  const { draft: existingDraft } = escolherVersoesDaTela(
    versions ?? [],
        // MEASURED, not guessed. The pointer is what the engine executes (`agent-config.ts`
    // does `join … on v.id = a.published_version_id`);
    // does `join … on v.id = a.published_version_id`);
    agent.published_version_id ?? null,
  );

  if (existingDraft) {
        // PATCH on the existing draft — does not inflate the version sequence.
    const patchValidated = versionPatchSchema.safeParse(payload);
    if (!patchValidated.success) {
      return { ok: false, error: "validation_failed", details: patchValidated.error.flatten() };
    }
    const update: Record<string, unknown> = { ...patchValidated.data };
    const { data: updated, error } = await admin
      .from("ai_agent_versions")
      .update(update)
      .eq("id", existingDraft.id)
      .eq("organization_id", activeOrg.orgId)
      .select(VERSION_COLUMNS)
      .single();

    if (error || !updated) {
      return { ok: false, error: "internal_error", message: error?.message };
    }

    void audit({
      action: "ai_agent.version_updated",
      actorUserId: authUser.id,
      organizationId: activeOrg.orgId,
      resourceType: "ai_agent_version",
      resourceId: existingDraft.id,
      requestId,
      metadata: { agent_id: agentId, fields: Object.keys(update) },
    });

    if (parsedRegistry?.success) {
      const r = await saveAgentRegistry(admin, {
        agentId,
        orgId: activeOrg.orgId,
        actorUserId: authUser.id,
        requestId,
        atual: agent,
        pedido: parsedRegistry.data,
      });
            // The two writes are not atomic. The outcome has to say what it
      // wrote: a generic green toast here reproduces the defect with another face.
            // wrote: a generic green toast here reproduces the defect with another face.
      if ("erro" in r) {
        if (ehNomeDeAgenteRepetido(r.doBanco)) {
                    // The draft WAS saved — what did not go in was the registry name.
          return {
            ok: false,
            error: CODIGO_NOME_DE_AGENTE_EM_USO,
            message: `${NOME_DE_AGENTE_EM_USO} ${RASCUNHO_SALVO_NOME_NAO_MUDOU}`,
          };
        }
        return {
          ok: false,
          error: "internal_error",
          message: `The draft was saved, but the agent's profile wasn't: ${r.erro}`,
        };
      }
      if (r.mudou.length > 0) revalidatePath("/app/ai/agents");
    }

    revalidatePath(`/app/ai/agents/${agentId}`);
    return {
      ok: true,
      data: {
        version_id: existingDraft.id,
        version_number: existingDraft.version_number,
      },
    };
  }

    // Creates draft v(max+1) with retry on 23505.
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: maxRow } = await admin
      .from("ai_agent_versions")
      .select("version_number")
      .eq("agent_id", agentId)
      .eq("organization_id", activeOrg.orgId)
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle();
    const nextNumber = (maxRow?.version_number ?? 0) + 1;

    const { data: created, error } = await admin
      .from("ai_agent_versions")
      .insert({
        organization_id: activeOrg.orgId,
        agent_id: agentId,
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
        operator_enabled: v.operator_enabled,
        operator_model: v.operator_model,
        operator_tool_ids: v.operator_tool_ids,
        pipeline_ids: v.pipeline_ids,
        knowledge_source_ids: v.knowledge_source_ids,
        skill_names: v.skill_names,
        split_messages: v.split_messages,
        split_max_chars: v.split_max_chars,
        inbound_debounce_ms: v.inbound_debounce_ms ?? null,
        reply_min_interval_ms: v.reply_min_interval_ms ?? null,
        followup: v.followup,
        voz_enabled: v.voz_enabled,
        voz_quando: v.voz_quando,
        status: "draft",
        created_by: authUser.id,
      })
      .select("id, version_number")
      .single();

    if (!error && created) {
      void audit({
        action: "ai_agent.version_created",
        actorUserId: authUser.id,
        organizationId: activeOrg.orgId,
        resourceType: "ai_agent_version",
        resourceId: created.id,
        requestId,
        metadata: { agent_id: agentId, version_number: created.version_number },
      });
      if (parsedRegistry?.success) {
        const r = await saveAgentRegistry(admin, {
          agentId,
          orgId: activeOrg.orgId,
          actorUserId: authUser.id,
          requestId,
          atual: agent,
          pedido: parsedRegistry.data,
        });
        if ("erro" in r) {
          if (ehNomeDeAgenteRepetido(r.doBanco)) {
                        // Same outcome as the branch above: draft saved, name did not.
            return {
              ok: false,
              error: CODIGO_NOME_DE_AGENTE_EM_USO,
              message: `${NOME_DE_AGENTE_EM_USO} ${RASCUNHO_SALVO_NOME_NAO_MUDOU}`,
            };
          }
          return {
            ok: false,
            error: "internal_error",
            message: `The draft was saved, but the agent's profile wasn't: ${r.erro}`,
          };
        }
        if (r.mudou.length > 0) revalidatePath("/app/ai/agents");
      }

      revalidatePath(`/app/ai/agents/${agentId}`);
      return { ok: true, data: { version_id: created.id, version_number: created.version_number } };
    }
    if (error?.code !== "23505") {
      return { ok: false, error: "internal_error", message: error?.message };
    }
  }
  return { ok: false, error: "internal_error", message: "Versioning conflict." };
}

// publishAgentAction

export async function publishAgentAction(
  agentId: string,
  versionId: string,
): Promise<ActionResult<{ version_id: string; previous_version_id: string | null }>> {
  if (!UUID_RX.test(agentId) || !UUID_RX.test(versionId)) {
    return { ok: false, error: "invalid_request" };
  }
  const guard = await ensureAdmin();
  if (!guard.ok) return guard;
  const { authUser, activeOrg } = guard;

  const requestId = randomUUID();
  const admin = createAdminClient();

    // Tool ids check (mirrors publish/route.ts).
  const valid = new Set<string>(VALID_TOOL_IDS as readonly string[]);
  const { data: targetV } = await admin
    .from("ai_agent_versions")
    .select("id, agent_id, tool_ids")
    .eq("id", versionId)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  if (!targetV || targetV.agent_id !== agentId) {
    return { ok: false, error: "version_not_found" };
  }
  const tools = (targetV.tool_ids ?? []) as string[];
  const invalid = tools.filter((t) => !toolIdAceito(t, valid));
  if (invalid.length > 0) {
    return { ok: false, error: "tool_id_invalid", details: { invalid } };
  }

  const result = await publishAgentVersion(admin, {
    orgId: activeOrg.orgId,
    agentId,
    versionId,
    quemPublicou: { actorUserId: authUser.id, requestId },
  });

  if (!result.ok) {
    if (PUBLISH_ERROR_CODES.has(result.code as string)) {
      return { ok: false, error: result.code };
    }
    return { ok: false, error: "internal_error" };
  }

  void admin
    .from("event_log")
    .insert({
      organization_id: activeOrg.orgId,
      event_type: "ai_agent.published",
            // `entity_kind` is NOT NULL without a default (`baseline.sql`): without this line the
      // insert violates the constraint and the publication event is NEVER written.
            // insert violates the constraint and the publication event is NEVER written.
      entity_kind: "ai_agent",
      payload: {
        agent_id: result.agent_id,
        version_id: result.version_id,
        previous_version_id: result.previous_version_id,
        published_at: result.published_at,
      },
    })
    .then(({ error }) => {
      if (error) console.error("[saveAgentDraftAction/publish] event_log error", error.message);
    });

  void audit({
    action: "ai_agent.published",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "ai_agent",
    resourceId: agentId,
    requestId,
    metadata: { version_id: result.version_id, previous_version_id: result.previous_version_id },
  });

  revalidatePath(`/app/ai/agents/${agentId}`);
  revalidatePath("/app/ai/agents");
  return {
    ok: true,
    data: { version_id: result.version_id, previous_version_id: result.previous_version_id },
  };
}

// revertToVersionAction

export async function revertToVersionAction(
  agentId: string,
  versionId: string,
): Promise<
  ActionResult<{
    new_version_id: string;
    new_version_number: number;
    previous_version_id: string | null;
  }>
> {
  if (!UUID_RX.test(agentId) || !UUID_RX.test(versionId)) {
    return { ok: false, error: "invalid_request" };
  }
  const guard = await ensureAdmin();
  if (!guard.ok) return guard;
  const { authUser, activeOrg } = guard;

  const requestId = randomUUID();
  const admin = createAdminClient();

  const { data: agent } = await admin
    .from("ai_agents")
    .select("id, archived_at")
    .eq("id", agentId)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  if (!agent) return { ok: false, error: "not_found" };
  if (agent.archived_at) return { ok: false, error: "agent_archived" };

  const { data: source } = await admin
    .from("ai_agent_versions")
    .select(VERSION_COLUMNS)
    .eq("id", versionId)
    .eq("organization_id", activeOrg.orgId)
    .eq("agent_id", agentId)
    .maybeSingle();
  if (!source) return { ok: false, error: "version_not_found" };

    // Mirrors the publish tool_id check.
  const tools = ((source as { tool_ids: string[] | null }).tool_ids ?? []) as string[];
  const valid = new Set<string>(VALID_TOOL_IDS as readonly string[]);
  const invalid = tools.filter((t) => !toolIdAceito(t, valid));
  if (invalid.length > 0) {
    return { ok: false, error: "tool_id_invalid", details: { invalid } };
  }

    // Going back to a version from when the subscription was on would rewrite the
  // provider the installation turned off — the same rule as saving.
    // provider the installation turned off — the same rule as saving.
  const escopo = await validarEscopoDaVersao(admin, activeOrg.orgId, {
    provider: (source as { provider: string }).provider,
  });
  if (!escopo.ok) {
    return { ok: false, error: codigoDoEscopo(escopo), message: mensagemDoEscopo(escopo) };
  }

    // Creates an identical draft with retry on 23505 (race on version_number).
  type SourceRow = {
    system_prompt: string;
    provider: string;
    model: string;
    credential_id: string;
    tool_ids: string[];
    trigger_config: Record<string, unknown> | null;
        // Null since 0239: the source version may be a draft of someone who has not
    // connected WhatsApp yet, and duplicating it copies the "no number" forward.
        // connected WhatsApp yet, and duplicating it copies the "no number" forward.
    channel_session_id: string | null;
    max_steps: number;
    token_budget: number;
    cost_budget_cents: number;
    history_message_window: number;
    history_token_window: number;
    handoff_keywords: string[];
    handoff_tool_enabled: boolean;
    handoff_legal_enabled: boolean;
    image_vision_enabled: boolean | null;
    proposal_ai_draft_enabled: boolean;
    cases_enabled: boolean;
    operator_enabled: boolean;
    operator_model: string | null;
    operator_tool_ids: string[];
    pipeline_ids: string[];
    knowledge_source_ids: string[];
    skill_names: string[] | null;
    split_messages: boolean;
    split_max_chars: number;
    inbound_debounce_ms: number | null;
    reply_min_interval_ms: number | null;
    followup: unknown;
    voz_enabled: boolean;
    voz_quando: "nunca" | "espelhar" | "sempre" | "quando_pede";
  };
  const src = source as unknown as SourceRow;

  let createdId: string | null = null;
  let createdNumber: number | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: maxRow } = await admin
      .from("ai_agent_versions")
      .select("version_number")
      .eq("agent_id", agentId)
      .eq("organization_id", activeOrg.orgId)
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle();
    const nextNumber = (maxRow?.version_number ?? 0) + 1;

    const { data: created, error } = await admin
      .from("ai_agent_versions")
      .insert({
        organization_id: activeOrg.orgId,
        agent_id: agentId,
        version_number: nextNumber,
        system_prompt: src.system_prompt,
        provider: src.provider,
        model: src.model,
        credential_id: src.credential_id,
        tool_ids: src.tool_ids,
        trigger_config: src.trigger_config ?? undefined,
        channel_session_id: src.channel_session_id,
        max_steps: src.max_steps,
        token_budget: src.token_budget,
        cost_budget_cents: src.cost_budget_cents,
        history_message_window: src.history_message_window,
        history_token_window: src.history_token_window,
        handoff_keywords: src.handoff_keywords,
        handoff_tool_enabled: src.handoff_tool_enabled,
                // Revert/duplicate carries the key along: going back to a version without it
        // would publish a configuration that never existed (same rule as …
                // would publish a configuration that never existed (same rule as …
        handoff_legal_enabled: src.handoff_legal_enabled,
                // The photo view goes along by the same rule (9108).
        image_vision_enabled: src.image_vision_enabled ?? true,
        proposal_ai_draft_enabled: src.proposal_ai_draft_enabled,
        cases_enabled: src.cases_enabled,
        operator_enabled: src.operator_enabled,
        operator_model: src.operator_model,
        operator_tool_ids: src.operator_tool_ids,
                // The revert carries the scope along: going back to a version and NOT restoring
        // its permission would publish a configuration that never existed. …
                // its permission would publish a configuration that never existed. …
        pipeline_ids: src.pipeline_ids,
        knowledge_source_ids: src.knowledge_source_ids ?? [],
                // The skills go along by the same rule: reverting and having the agent use
        // all of them again (or another list) would publish a configuration that never existed.
                // all of them again (or another list) would publish a configuration that never existed.
        skill_names: src.skill_names ?? null,
        split_messages: src.split_messages,
        split_max_chars: src.split_max_chars,
        inbound_debounce_ms: src.inbound_debounce_ms ?? null,
        reply_min_interval_ms: src.reply_min_interval_ms ?? null,
        followup: src.followup,
                // The voice goes along by the same rule: reverting to a version that spoke
        // and having it come back silent would publish a configuration that never existed.
                // and having it come back silent would publish a configuration that never existed.
        voz_enabled: src.voz_enabled,
        voz_quando: src.voz_quando,
        status: "draft",
        created_by: authUser.id,
      })
      .select("id, version_number")
      .single();

    if (!error && created) {
      createdId = created.id;
      createdNumber = created.version_number;
      break;
    }
    if (error?.code !== "23505") {
      return { ok: false, error: "internal_error", message: error?.message };
    }
  }
  if (!createdId || createdNumber == null) {
    return { ok: false, error: "internal_error", message: "Versioning conflict." };
  }

  const result = await publishAgentVersion(admin, {
    orgId: activeOrg.orgId,
    agentId,
    versionId: createdId,
    quemPublicou: { actorUserId: authUser.id, requestId },
  });
  if (!result.ok) {
        // Rollback: removes the orphan draft so it does not leave litter (the draft only exists
    // as a vehicle for the publish; without a publish, it has no reason to be).
        // as a vehicle for the publish; without a publish, it has no reason to be).
    await admin
      .from("ai_agent_versions")
      .delete()
      .eq("id", createdId)
      .eq("organization_id", activeOrg.orgId)
      .eq("status", "draft");
    if (PUBLISH_ERROR_CODES.has(result.code as string)) {
      return { ok: false, error: result.code };
    }
    return { ok: false, error: "internal_error" };
  }

  void admin
    .from("event_log")
    .insert({
      organization_id: activeOrg.orgId,
      event_type: "ai_agent.published",
            // `entity_kind` is NOT NULL without a default (`baseline.sql`): without this line the
      // insert violates the constraint and the publication event is NEVER written.
            // insert violates the constraint and the publication event is NEVER written.
      entity_kind: "ai_agent",
      payload: {
        agent_id: result.agent_id,
        version_id: result.version_id,
        previous_version_id: result.previous_version_id,
        published_at: result.published_at,
      },
    })
    .then(({ error }) => {
      if (error) console.error("[revertToVersionAction/event_log] error", error.message);
    });

  void audit({
    action: "ai_agent.reverted",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "ai_agent",
    resourceId: agentId,
    requestId,
    metadata: {
      from_version_id: versionId,
      new_version_id: createdId,
      new_version_number: createdNumber,
      previous_version_id: result.previous_version_id,
    },
  });

  revalidatePath(`/app/ai/agents/${agentId}`);
  revalidatePath("/app/ai/agents");
  return {
    ok: true,
    data: {
      new_version_id: createdId,
      new_version_number: createdNumber,
      previous_version_id: result.previous_version_id,
    },
  };
}

// createMcpAgentAction (/ai/agents/new page)

export async function createMcpAgentAction(
  payload: unknown,
): Promise<ActionResult<{ agent_id: string }>> {
  const guard = await ensureAdmin();
  if (!guard.ok) return guard;
  const { authUser, activeOrg } = guard;

  const parsed = agentMcpCreateSchema.safeParse(payload);
  if (!parsed.success) {
    return { ok: false, error: "validation_failed", details: parsed.error.flatten() };
  }

  const requestId = randomUUID();
  const admin = createAdminClient();

    // Before the first write: refused here, so no orphan agent is left behind.
  const escopo = await validarEscopoDaVersao(admin, activeOrg.orgId, parsed.data.version);
  if (!escopo.ok) {
    return { ok: false, error: codigoDoEscopo(escopo), message: mensagemDoEscopo(escopo) };
  }

    // Creates agent kind='mcp_agent' + v1 draft. Compensates with a rollback if the version fails.
  const { data: agentRow, error: agentErr } = await admin
    .from("ai_agents")
    .insert({
      organization_id: activeOrg.orgId,
      name: parsed.data.name,
      description: parsed.data.description ?? null,
      model: parsed.data.version.model,
      system_prompt: parsed.data.version.system_prompt,
      kind: "mcp_agent",
      priority: parsed.data.priority,
      is_active: false,
      is_default: false,
      created_by: authUser.id,
    })
    .select("id")
    .single();

  if (agentErr || !agentRow) {
        // Name repeated in the organization (#3952): the `ai_agents_name_unique` index is
    // `(organization_id, name)`.
    // `(organization_id, name)`.
    if (ehNomeDeAgenteRepetido(agentErr)) {
      return { ok: false, error: CODIGO_NOME_DE_AGENTE_EM_USO };
    }
    return { ok: false, error: "internal_error", message: agentErr?.message };
  }

  const v = parsed.data.version;
  const { error: versionErr } = await admin.from("ai_agent_versions").insert({
    organization_id: activeOrg.orgId,
    agent_id: agentRow.id,
    version_number: 1,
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
    inbound_debounce_ms: v.inbound_debounce_ms ?? null,
    reply_min_interval_ms: v.reply_min_interval_ms ?? null,
    followup: v.followup,
    voz_enabled: v.voz_enabled,
    voz_quando: v.voz_quando,
        // The body ACCEPTED these five and the INSERT dropped them: creating the assistant
    // through the screen with the Operator role, pipeline scope or a marked material produced …
        // through the screen with the Operator role, pipeline scope or a marked material produced …
    operator_enabled: v.operator_enabled,
    operator_model: v.operator_model,
    operator_tool_ids: v.operator_tool_ids,
    pipeline_ids: v.pipeline_ids,
    knowledge_source_ids: v.knowledge_source_ids,
    skill_names: v.skill_names,
    status: "draft",
    created_by: authUser.id,
  });

  if (versionErr) {
        // Compensation — archives the freshly created agent to avoid litter.
    await admin
      .from("ai_agents")
      .update({ archived_at: new Date().toISOString() })
      .eq("id", agentRow.id)
      .eq("organization_id", activeOrg.orgId);
    return { ok: false, error: "internal_error", message: versionErr.message };
  }

  void audit({
    action: "ai_agent.created",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "ai_agent",
    resourceId: agentRow.id,
    requestId,
    metadata: { kind: "mcp_agent" },
  });

  revalidatePath("/app/ai/agents");
  return { ok: true, data: { agent_id: agentRow.id } };
}
