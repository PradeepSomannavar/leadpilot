
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  MENSAGEM_PROVEDOR_DESLIGADO,
  provedorDesligadoNaInstalacao,
} from "@/lib/ai/pontos/provedores-oferecidos";
import { nomeDaCopia } from "@/lib/followup/nome-da-copia";

import { mcpAgentDraftRecords } from "./create-draft";
import { corpoLegadoComoCorpoDeCriacao } from "./legado-para-versao";
import { agentMcpCreateSchema } from "./validation";

export const DUPLICATE_AGENT_COLUMNS =
  "id, organization_id, name, description, model, system_prompt, is_active, is_default, kind, priority, published_version_id, archived_at, config, guardrails, active_kb_version_id, created_at, updated_at";


export const DUPLICATE_VERSION_COLUMNS =
  "id, organization_id, agent_id, version_number, system_prompt, provider, model, credential_id, tool_ids, trigger_config, channel_session_id, max_steps, token_budget, cost_budget_cents, history_message_window, history_token_window, handoff_keywords, handoff_tool_enabled, handoff_legal_enabled, proposal_ai_draft_enabled, cases_enabled, split_messages, split_max_chars, followup, voz_enabled, voz_quando, operator_enabled, operator_model, operator_tool_ids, status, published_at, superseded_at, created_at, created_by,pipeline_ids,knowledge_source_ids,skill_names,image_vision_enabled,provisioning_origin,inbound_debounce_ms,reply_min_interval_ms";

export type DuplicateAgentError =
  | "not_found"
  | "no_version_to_duplicate"
  | "agent_insert_failed"
  | "version_insert_failed"
  | "provedor_desligado";

export type DuplicateAgentResult =
  | {
      ok: true;
      agent: Record<string, unknown>;
      version: Record<string, unknown> | null;

      sourceVersionId: string | null;
    }
  | { ok: false; error: DuplicateAgentError; message?: string };


export function versionPayloadFrom(src: Record<string, unknown>) {
  return {
    system_prompt: src.system_prompt,
    provider: src.provider,
    model: src.model,
    credential_id: src.credential_id,
    tool_ids: src.tool_ids,
    trigger_config: src.trigger_config,
    channel_session_id: src.channel_session_id,
    max_steps: src.max_steps,
    token_budget: src.token_budget,
    cost_budget_cents: src.cost_budget_cents,
    history_message_window: src.history_message_window,
    history_token_window: src.history_token_window,
    handoff_keywords: src.handoff_keywords,
    handoff_tool_enabled: src.handoff_tool_enabled,

    handoff_legal_enabled: src.handoff_legal_enabled,


    image_vision_enabled: src.image_vision_enabled ?? true,
    proposal_ai_draft_enabled: src.proposal_ai_draft_enabled,
    cases_enabled: src.cases_enabled,


    operator_enabled: src.operator_enabled,
    operator_model: src.operator_model,
    operator_tool_ids: src.operator_tool_ids,
    split_messages: src.split_messages,
    split_max_chars: src.split_max_chars,
    inbound_debounce_ms: src.inbound_debounce_ms ?? null,
    reply_min_interval_ms: src.reply_min_interval_ms ?? null,
    followup: src.followup,
    voz_enabled: src.voz_enabled,
    voz_quando: src.voz_quando,


    pipeline_ids: src.pipeline_ids ?? [],
    knowledge_source_ids: src.knowledge_source_ids ?? [],

    skill_names: src.skill_names ?? null,
  };
}


export async function pickSourceVersion(
  admin: SupabaseClient,
  orgId: string,
  agentId: string,
): Promise<Record<string, unknown> | null> {
  const { data: draft } = await admin
    .from("ai_agent_versions")
    .select(DUPLICATE_VERSION_COLUMNS)
    .eq("organization_id", orgId)
    .eq("agent_id", agentId)
    .eq("status", "draft")
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (draft) return draft as Record<string, unknown>;

  const { data: published } = await admin
    .from("ai_agent_versions")
    .select(DUPLICATE_VERSION_COLUMNS)
    .eq("organization_id", orgId)
    .eq("agent_id", agentId)
    .eq("status", "published")
    .limit(1)
    .maybeSingle();
  return (published as Record<string, unknown> | null) ?? null;
}


const AGENT_NAME_CAP = 120;

/**
 * Nome da cópia, LIVRE na organização. `ai_agents` tem `unique
 * (organization_id, name)`:
 */
export function nomeLivreDoAgente(original: string, occupied: Iterable<string>): string {
  return nomeDaCopia(original, occupied, { teto: AGENT_NAME_CAP, raizVazia: "Agent" });
}


export function modeloDoCadastroDaCopia(
  srcAgent: Record<string, unknown>,
  srcVersion: Record<string, unknown> | null,
): unknown {
  const provider = typeof srcVersion?.provider === "string" ? srcVersion.provider.trim() : "";
  const model = typeof srcVersion?.model === "string" ? srcVersion.model.trim() : "";
  if (provider && model) return `${provider}/${model}`;
  return srcAgent.model;
}


function isDuplicateName(error: { code?: string; message?: string } | null): boolean {
  return error?.code === "23505" && (error.message ?? "").includes("ai_agents_name_unique");
}

export async function duplicateAgentWithVersion(
  admin: SupabaseClient,
  input: { orgId: string; agentId: string; actorUserId: string; requireVersion: boolean },
): Promise<DuplicateAgentResult> {
  const { orgId, agentId, actorUserId, requireVersion } = input;

  const { data: srcAgent } = await admin
    .from("ai_agents")
    .select(DUPLICATE_AGENT_COLUMNS)
    .eq("id", agentId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!srcAgent) return { ok: false, error: "not_found" };

  const src = srcAgent as Record<string, unknown>;
  const isMcp = src.kind === "mcp_agent";



  const srcVersion = await pickSourceVersion(admin, orgId, agentId);



  const legacyUnversionedOrigin = !isMcp && !srcVersion;



  if (!srcVersion && !legacyUnversionedOrigin && requireVersion) {
    return { ok: false, error: "no_version_to_duplicate" };
  }

  // Nomes já usados NESTA organização: o índice é `unique (organization_id,
  // name)`, então outra organização com o mesmo nome não concorre.
  const availableName = async (alsoOccupied: string[] = []): Promise<string> => {
    const { data: occupiedNames } = await admin
      .from("ai_agents")
      .select("name")
      .eq("organization_id", orgId);
    return nomeLivreDoAgente(String(src.name), [
      ...(occupiedNames ?? []).map((row) => String((row as { name: unknown }).name)),
      ...alsoOccupied,
    ]);
  };
  let name = await availableName();



  const legacyBody = legacyUnversionedOrigin
    ? agentMcpCreateSchema.safeParse(
        corpoLegadoComoCorpoDeCriacao({
          system_prompt: (src.system_prompt as string | null) ?? null,
          model: (src.model as string | null) ?? null,
          name: name,
          description: (src.description as string | null) ?? null,
          priority: (src.priority as number | null) ?? 0,
        }),
      )
    : null;
  if (legacyBody && !legacyBody.success) {
    return { ok: false, error: "agent_insert_failed", message: legacyBody.error.message };
  }
  const legacyRecord = legacyBody
    ? mcpAgentDraftRecords({ orgId, userId: actorUserId }, legacyBody.data)
    : null;



  if (await provedorDesligadoNaInstalacao(admin, srcVersion?.provider as string | undefined)) {
    return { ok: false, error: "provedor_desligado", message: MENSAGEM_PROVEDOR_DESLIGADO };
  }



  const insertAgent = (attemptedName: string) =>
    admin
      .from("ai_agents")
      .insert({
        organization_id: orgId,


        name: attemptedName,
        description: legacyRecord ? legacyRecord.agent.description : src.description,


        model: legacyRecord ? legacyRecord.agent.model : modeloDoCadastroDaCopia(src, srcVersion),
        system_prompt: legacyRecord ? legacyRecord.agent.system_prompt : src.system_prompt,


        kind: legacyRecord ? "mcp_agent" : (src.kind ?? "rag_bot"),
        priority: src.priority ?? 0,


        is_active: isMcp ? true : false,
        is_default: false,
        config: src.config ?? {},
        guardrails: src.guardrails ?? null,
        active_kb_version_id: src.active_kb_version_id,
        created_by: actorUserId,
      })
      .select(DUPLICATE_AGENT_COLUMNS)
      .single();

  let { data: newAgent, error: agentErr } = await insertAgent(name);

  for (let attempt = 1; attempt < 3 && isDuplicateName(agentErr); attempt++) {
    name = await availableName([name]);
    ({ data: newAgent, error: agentErr } = await insertAgent(name));
  }

  if (agentErr || !newAgent) {
    return { ok: false, error: "agent_insert_failed", message: agentErr?.message };
  }



  const versionOrigin: Record<string, unknown> = legacyRecord
    ? (legacyRecord.version as Record<string, unknown>)
    : (srcVersion as Record<string, unknown>);

  const { data: newVersion, error: versionErr } = await admin
    .from("ai_agent_versions")
    .insert({
      ...versionPayloadFrom(versionOrigin),
      organization_id: orgId,
      agent_id: (newAgent as { id: string }).id,
      version_number: 1,
      status: "draft",
      created_by: actorUserId,
    })
    .select(DUPLICATE_VERSION_COLUMNS)
    .single();

  if (versionErr || !newVersion) {

    await admin
      .from("ai_agents")
      .update({ archived_at: new Date().toISOString() })
      .eq("id", (newAgent as { id: string }).id);
    return { ok: false, error: "version_insert_failed", message: versionErr?.message };
  }

  return {
    ok: true,
    agent: newAgent as Record<string, unknown>,
    version: newVersion as Record<string, unknown>,
    sourceVersionId: srcVersion ? (srcVersion as { id: string }).id : null,
  };
}
