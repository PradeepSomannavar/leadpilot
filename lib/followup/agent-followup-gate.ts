
import type { SupabaseClient } from "@supabase/supabase-js";


export const GATILHOS_QUE_EXIGEM_AGENTE = [
  "silence",
  "stage_change",
  "case_opened",
  "appointment_no_show",
  "inbound_after_silence",
  "lead_created",
] as const;

export type GatilhoQueExigeAgente = (typeof GATILHOS_QUE_EXIGEM_AGENTE)[number];

export function exigeAgente(kind: string): kind is GatilhoQueExigeAgente {
  return (GATILHOS_QUE_EXIGEM_AGENTE as readonly string[]).includes(kind);
}


export type NoDeGatilho = { id: string; pedeAgente: boolean };

type GraphNode = { id: string; type: string; config?: Record<string, unknown> };


export function fluxoPedeAgente(graph: { nodes: ReadonlyArray<GraphNode> }): boolean {
  return graph.nodes.some((n) => {
    if (n.type === "ai_classify") return true;
    const mode = n.config?.mode;
    return (n.type === "wait" && mode === "smart") || (n.type === "action" && mode === "ai_message");
  });
}

export function noDeGatilhoDoGrafo(graph: { nodes: ReadonlyArray<GraphNode> }): NoDeGatilho | null {
  const trigger = graph.nodes.find((n) => n.type === "trigger");
  if (!trigger) return null;
  return { id: trigger.id, pedeAgente: fluxoPedeAgente(graph) };
}


export function agenteDoGatilhoAutomatico(
  agentId: string | null,
  requestsAgent: boolean,
): { agentId: string | null; barrado: boolean } {
  if (agentId !== null) return { agentId, barrado: false };
  if (!requestsAgent) return { agentId: null, barrado: false };
  return { agentId: null, barrado: true };
}

export async function decidirAgenteDoEnrollmentAutomatico(
  db: FollowupGateDb,
  orgId: string,
  pointerId: string,
  requestsAgentLocal: boolean,

  channelConversation?: string | null,
): Promise<{ agentId: string | null; barrado: boolean }> {
  const agentId = await resolveAgentForAutomaticTrigger(db, orgId, pointerId, channelConversation);
  return agenteDoGatilhoAutomatico(agentId, requestsAgentLocal);
}


export interface EnabledFollowupAgent {
  agentId: string;
  pointerIds: string[];

  channelSessionIds?: readonly string[];
}


export interface FollowupGateDb {

  loadEnabledPublishedFollowupAgents(orgId: string): Promise<EnabledFollowupAgent[]>;
}


function agentsEnablingPointer(
  agents: EnabledFollowupAgent[],
  pointerId: string,
  channelConversationLocal?: string | null,
): string[] {
  const channel = channelConversationLocal ?? null;
  return agents
    .filter((a) => a.pointerIds.includes(pointerId))
    // Agente que não atende neste número não é candidato a um canal CONCRETO:
    // escolher "quem sobrou" é exatamente o defeito do #3852 (persona do número
    // errado). "Atende" é a LISTA — número próprio + roteadores ativos de que é
    // membro ou fallback (#3928); sem canal, a lista não filtra nada.
    .filter((a) => channel === null || (a.channelSessionIds ?? []).includes(channel))
    .map((a) => a.agentId)
    .sort();
}


export async function isPointerEnabledForAutomaticTrigger(
  db: FollowupGateDb,
  orgId: string,
  pointerId: string,
): Promise<boolean> {
  const agents = await db.loadEnabledPublishedFollowupAgents(orgId);
  return agentsEnablingPointer(agents, pointerId).length > 0;
}


export async function resolveAgentForAutomaticTrigger(
  db: FollowupGateDb,
  orgId: string,
  pointerId: string,
  channelConversationLocal2?: string | null,
): Promise<string | null> {
  const agents = await db.loadEnabledPublishedFollowupAgents(orgId);
  return agentsEnablingPointer(agents, pointerId, channelConversationLocal2)[0] ?? null;
}

interface FollowupColumnShape {
  enabled?: unknown;
  flow_pointer_ids?: unknown;
}


export async function canalDaConversaSupabase(
  admin: SupabaseClient,
  orgId: string,
  conversationId: string,
): Promise<string | null> {
  const { data, error } = await admin
    .from("conversations")
    .select("channel_session_id")
    .eq("organization_id", orgId)
    .eq("id", conversationId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const channelLocal = (data as { channel_session_id?: string | null } | null)?.channel_session_id;
  return typeof channelLocal === "string" && channelLocal.length > 0 ? channelLocal : null;
}


async function numbersOfRouters(
  admin: SupabaseClient,
  orgId: string,
  agentIds: readonly string[],
): Promise<Map<string, string[]>> {
  const byAgentLocal = new Map<string, string[]>();
  const targets = new Set(agentIds);
  const notes = (agentId: string | null, channelLocal2: string | null): void => {
    if (agentId === null || channelLocal2 === null || !targets.has(agentId)) return;
    const list = byAgentLocal.get(agentId) ?? [];
    if (!list.includes(channelLocal2)) list.push(channelLocal2);
    byAgentLocal.set(agentId, list);
  };

  const { data: routers, error: errorRouters } = await admin
    .from("ai_routers")
    .select("id, channel_session_id, fallback_agent_id")
    .eq("organization_id", orgId)
    .eq("is_active", true);
  if (errorRouters) throw new Error(`followup_gate_query_failed: ${errorRouters.message}`);

  const channelOfRouter = new Map<string, string>();
  for (const r of (routers ?? []) as Array<{
    id: string;
    channel_session_id: string | null;
    fallback_agent_id: string | null;
  }>) {
    const channelLocal3 = typeof r.channel_session_id === "string" && r.channel_session_id.length > 0 ? r.channel_session_id : null;
    if (channelLocal3 === null) continue;
    channelOfRouter.set(r.id, channelLocal3);
    notes(r.fallback_agent_id, channelLocal3);
  }
  const routerIds = [...channelOfRouter.keys()];
  if (routerIds.length === 0) return byAgentLocal;

  const { data: members, error: errorMembers } = await admin
    .from("ai_router_members")
    .select("router_id, agent_id")
    .eq("organization_id", orgId)
    .in("router_id", routerIds);
  if (errorMembers) throw new Error(`followup_gate_query_failed: ${errorMembers.message}`);

  for (const m of (members ?? []) as Array<{ router_id: string; agent_id: string }>) {
    notes(m.agent_id, channelOfRouter.get(m.router_id) ?? null);
  }
  return byAgentLocal;
}

/**
 * Production adapter: lê `ai_agent_versions.{agent_id,followup,channel_session_id}`
 * via o client service-role real e completa cada agente com os números dos …
 */
export function createSupabaseFollowupGateDb(admin: SupabaseClient): FollowupGateDb {
  return {
    async loadEnabledPublishedFollowupAgents(orgId) {
      const { data, error } = await admin
        .from("ai_agent_versions")
        .select("agent_id, followup, channel_session_id")
        .eq("organization_id", orgId)
        .eq("status", "published");
      if (error) throw new Error(`followup_gate_query_failed: ${error.message}`);



      const byAgent = new Map<string, Set<string>>();

      const channels = new Map<string, string[]>();
      for (const row of (data ?? []) as Array<{
        agent_id: string;
        followup: FollowupColumnShape | null;
        channel_session_id: string | null;
      }>) {
        const f = row.followup;
        if (!f || f.enabled !== true || !Array.isArray(f.flow_pointer_ids)) continue;
        if (typeof row.channel_session_id === "string" && row.channel_session_id.length > 0) {
          const ofAgent = channels.get(row.agent_id) ?? [];
          if (!ofAgent.includes(row.channel_session_id)) ofAgent.push(row.channel_session_id);
          channels.set(row.agent_id, ofAgent);
        }
        const set = byAgent.get(row.agent_id) ?? new Set<string>();
        for (const id of f.flow_pointer_ids) {
          if (typeof id === "string") set.add(id);
        }
        if (set.size > 0) byAgent.set(row.agent_id, set);
      }
      if (byAgent.size === 0) return [];

      const ofRouters = await numbersOfRouters(admin, orgId, [...byAgent.keys()]);
      return [...byAgent].map(([agentId, ids]) => ({
        agentId,
        pointerIds: [...ids],
        channelSessionIds: [...new Set([...(channels.get(agentId) ?? []), ...(ofRouters.get(agentId) ?? [])])],
      }));
    },
  };
}
