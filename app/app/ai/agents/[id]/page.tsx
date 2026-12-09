import { notFound, redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { listSelectableChannels } from "@/lib/channels/selectable";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { offeredProviderIds } from "@/lib/ai/pontos/provedores-oferecidos";
import type { AgentRow } from "@/hooks/ai/useAgent";
import type { AgentVersionRow } from "@/hooks/ai/useAgentVersions";
import type { CredentialRow } from "@/hooks/ai/useCredentials";

import { LegacyRecovery } from "./_components/LegacyRecovery";
import { AgentOperation } from "./_components/AgentOperation";
import type { CollectionMaterial } from "./_components/BasesDoAgente";
import { AgentTabs } from "./_components/AgentTabs";
import { AgentEditorClient } from "./_client";
import type { PipelineResponseItem } from "@/hooks/pipelines/usePipelines";
import { pipelineCoverage, type MappingStage } from "@/lib/leads/agent-mapping";
import type { CoverageByPipeline } from "./_components/FunisDoAgente";
import { readEnvironment } from "@/lib/installation/ambiente";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { chooseDisplayVersions } from "@/lib/ai/agents/versoes-da-tela";
import { isUsableTimeZone } from "@/lib/tempo/fusos";
import { availableSkills } from "@/lib/ai/skills/skills-do-agente";

export const dynamic = "force-dynamic";

const AGENT_COLUMNS =
  "id, organization_id, name, description, model, system_prompt, is_active, is_default, kind, channel, priority, published_version_id, paused_at, operation_mode, operation_revision, archived_at, config, guardrails, active_kb_version_id, created_at, updated_at";

const VERSION_COLUMNS =
  "id, organization_id, agent_id, version_number, system_prompt, provider, model, credential_id, tool_ids, trigger_config, channel_session_id, max_steps, token_budget, cost_budget_cents, history_message_window, history_token_window, handoff_keywords, handoff_tool_enabled, handoff_legal_enabled, proposal_ai_draft_enabled, cases_enabled, split_messages, split_max_chars, followup, voz_enabled, voz_quando, operator_enabled, operator_model, operator_tool_ids, status, published_at, superseded_at, created_at, created_by,pipeline_ids,knowledge_source_ids,skill_names,image_vision_enabled,provisioning_origin,inbound_debounce_ms,reply_min_interval_ms";

const CREDENTIAL_COLUMNS =
  "id, organization_id, provider, label, api_key_last4, validated_at, validation_error, models_available, is_active, created_by, created_at, updated_at";

/**
 * Providers whose key came with the INSTALLATION (`.env`), not from the
 * Credentials screen.
 */
function installationProviders(): string[] {
  const a = readEnvironment();
  return Object.entries(a.chavesDeProvedor)
    .filter(([, hasKey]) => hasKey)
    .map(([id]) => id);
}

export default async function AgentEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    redirect("/403");
  }

  const supabase = await createClient();
  const { data: agentRow } = await supabase
    .from("ai_agents")
    .select(AGENT_COLUMNS)
    .eq("id", id)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();

  if (!agentRow) notFound();

  const agent = agentRow as unknown as AgentRow;
  const readOnly = ROLE_RANK[activeOrg.role] < ROLE_RANK.admin;

  // Voice agents do not use the version/publish flow (that flow is built around
  // `channel_session_id`, a WhatsApp number …
  if (agent.channel === "voice") {
    return (
      <div className="flex h-full flex-col gap-6 p-6">
        <AgentEditorClient agentId={id} initialData={agent} readOnly={readOnly} />
      </div>
    );
  }

  // mcp_agent: busca versions + lookups.
  const [versionsRes, credentialsRes, channelSessions, routerMemberRes, pipelineResult, acervoRes] =
    await Promise.all([
      supabase
        .from("ai_agent_versions")
        .select(VERSION_COLUMNS)
        .eq("organization_id", activeOrg.orgId)
        .eq("agent_id", id)
        .order("version_number", { ascending: false }),
      supabase
        .from("ai_provider_credentials_safe")
        .select(CREDENTIAL_COLUMNS)
        .eq("organization_id", activeOrg.orgId),
      listSelectableChannels(supabase, activeOrg.orgId),
      supabase
        .from("ai_router_members")
        .select("router_id, ai_routers(name, organization_id, channel_session_id)")
        .eq("organization_id", activeOrg.orgId)
        .eq("agent_id", id)
        .limit(1)
        .maybeSingle(),
  // Pipelines come with the page, not from a client fetch: selection uses
  // "no pipelines" to communicate something important, and a list that arrives empty …
      supabase
        .from("crm_pipelines")
        .select("id, name, slug, description, position, is_default")
        .eq("organization_id", activeOrg.orgId)
        .eq("is_archived", false)
        .order("position"),
  // The knowledge base comes with the page for the same reason as pipelines: the section uses
  // "no materials" to communicate something important, and a list that arrives empty …
      supabase
        .from("ai_knowledge_sources")
        .select("id, name, source_type, chunks_count, last_index_status, is_active")
        .eq("organization_id", activeOrg.orgId)
        .eq("is_active", true)
        .order("created_at", { ascending: true }),
    ]);

  const versions = (versionsRes.data ?? []) as unknown as AgentVersionRow[];
  const pipelines = (pipelineResult.data ?? []) as unknown as PipelineResponseItem[];
  const materiaisVivos = (acervoRes.data ?? []) as unknown as CollectionMaterial[];

  // How much of each pipeline the assistant can navigate (spec 17 step 4).
  const { data: stageResult } = await supabase
    .from("crm_stages")
    .select("id, name, is_won, is_lost, agent_stage_hint, pipeline_id")
    .eq("organization_id", activeOrg.orgId)
    .eq("is_archived", false);
  const stagesByPipeline = new Map<string, MappingStage[]>();
  for (const e of (stageResult ?? []) as Array<MappingStage & { pipeline_id: string }>) {
    stagesByPipeline.set(e.pipeline_id, [...(stagesByPipeline.get(e.pipeline_id) ?? []), e]);
  }
  const coverage: CoverageByPipeline = {};
  for (const f of pipelines) {
    const c = pipelineCoverage(stagesByPipeline.get(f.id) ?? []);
    coverage[f.id] = { traduzidos: c.traduzidos, total: c.total, mudo: c.mudo };
  }
  const credentials = (credentialsRes.data ?? []) as CredentialRow[];
  const routerMemberRow = routerMemberRes.data as {
    router_id: string;
    ai_routers: { name: string; organization_id: string; channel_session_id: string } | null;
  } | null;
  // The screen must not trust only an ai_router_members row: confirm that
  // the router itself belongs to the active organization before allowing publication.
  const routerDaOrg =
    routerMemberRow?.ai_routers?.organization_id === activeOrg.orgId
      ? { routerId: routerMemberRow.router_id, roteador: routerMemberRow.ai_routers }
      : null;
  const routerMembership = routerDaOrg
    ? {
        routerId: routerDaOrg.routerId,
        routerName: routerDaOrg.roteador.name,
        channelSessionId: routerDaOrg.roteador.channel_session_id,
        channelStatus:
          channelSessions.find((c) => c.id === routerDaOrg.roteador.channel_session_id)?.status ?? null,
      }
    : null;

  // The rule lives in `lib/ai/agents/versoes-da-tela.ts` (pure and tested): draft
  // CURRENT > published > latest existing version.
  const { draft, published, base, draftObsoleto } = chooseDisplayVersions(
    versions,
    agent.published_version_id ?? null,
  );

  // ARCHIVED material that remains CHECKED (issue #774). The collection is filtered by
  // `is_active = true`, so a checked, archived ID did not return to the screen:
  const checkedIdsOutsideList = (base?.knowledge_source_ids ?? []).filter(
    (id) => !materiaisVivos.some((m) => m.id === id),
  );
  const checkedArchivedResult = checkedIdsOutsideList.length
    ? await supabase
        .from("ai_knowledge_sources")
        .select("id, name, source_type, chunks_count, last_index_status, is_active")
        .eq("organization_id", activeOrg.orgId)
        .in("id", checkedIdsOutsideList)
    : null;
  const checkedArchivedMaterials = (checkedArchivedResult?.data ??
    []) as unknown as CollectionMaterial[];
  const materiais = [...materiaisVivos, ...checkedArchivedMaterials];

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <AgentOperation agent={agent} readOnly={readOnly} />
      {(agent.kind ?? "rag_bot") !== "mcp_agent" && !agent.published_version_id && (
        <LegacyRecovery
          agent={agent}
          channels={channelSessions}
          credentials={credentials}
          hasVersion={versions.length > 0 && !(versions.length===1 && (versions[0] as AgentVersionRow & {provisioning_origin?:string}).provisioning_origin==="legacy_reconciliation")}
          readOnly={readOnly}
        />
      )}
      <AgentTabs
        agent={agent}
        draft={draft}
        published={published}
        base={base}
        draftObsoleto={draftObsoleto}
        versions={versions}
        credentials={credentials}
        provedoresDaInstalacao={installationProviders()}
        provedoresOferecidos={await offeredProviderIds(createAdminClient())}
        channelSessions={channelSessions}
        funis={pipelines}
        cobertura={coverage}
        materiais={materiais}
        skills={await availableSkills(createAdminClient(), activeOrg.orgId)}
        routerMembership={routerMembership}
        readOnly={readOnly}
        organizationTimezone={isUsableTimeZone(activeOrg.timezone)}
        mcpPorAgente={await isModuleEnabled(createAdminClient(), "mcp_por_agente")}
      />
    </div>
  );
}
