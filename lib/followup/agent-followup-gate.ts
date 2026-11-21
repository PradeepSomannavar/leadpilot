/**
 * Gate de gatilho AUTOMÁTICO de follow-up (Task 7.2) + resolução do agente que
 * ARMA o pointer (Task 8.6).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

/** OS GATILHOS QUE MORREM SEM AGENTE — a lista, com o produtor de cada um ao lado. */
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

/** Nó de gatilho do grafo publicado + se o fluxo precisa de um agente de IA. */
export type NoDeGatilho = { id: string; pedeAgente: boolean };

type NoDoGrafo = { id: string; type: string; config?: Record<string, unknown> };

/**
 * O grafo pede um agente publicado quando algum nó chama modelo.
 * Texto fixo, template, `match_reply` e espera fixa não pedem.
 */
export function fluxoPedeAgente(graph: { nodes: ReadonlyArray<NoDoGrafo> }): boolean {
  return graph.nodes.some((n) => {
    if (n.type === "ai_classify") return true;
    const mode = n.config?.mode;
    return (n.type === "wait" && mode === "smart") || (n.type === "action" && mode === "ai_message");
  });
}

export function noDeGatilhoDoGrafo(graph: { nodes: ReadonlyArray<NoDoGrafo> }): NoDeGatilho | null {
  const trigger = graph.nodes.find((n) => n.type === "trigger");
  if (!trigger) return null;
  return { id: trigger.id, pedeAgente: fluxoPedeAgente(graph) };
}

/**
 * Sem agente: fluxo de texto fixo segue (`agent_id` nulo); fluxo que pede IA
 * é barrado. Com agente, pina o id — o grafo não muda essa escolha.
 */
export function agenteDoGatilhoAutomatico(
  agentId: string | null,
  pedeAgente: boolean,
): { agentId: string | null; barrado: boolean } {
  if (agentId !== null) return { agentId, barrado: false };
  if (!pedeAgente) return { agentId: null, barrado: false };
  return { agentId: null, barrado: true };
}

export async function decidirAgenteDoEnrollmentAutomatico(
  db: FollowupGateDb,
  orgId: string,
  pointerId: string,
  pedeAgente: boolean,
  /** Canal da conversa (`conversations.channel_session_id`). Ausente/nulo = decisão por organização, a de sempre. */
  canalConversa?: string | null,
): Promise<{ agentId: string | null; barrado: boolean }> {
  const agentId = await resolveAgentForAutomaticTrigger(db, orgId, pointerId, canalConversa);
  return agenteDoGatilhoAutomatico(agentId, pedeAgente);
}

/** Um agente publicado da org com follow-up habilitado + os pointers que ele arma. */
export interface EnabledFollowupAgent {
  agentId: string;
  pointerIds: string[];
  /** Os NÚMEROS em que este agente atende (`channel_session_id`). */
  channelSessionIds?: readonly string[];
}

/** Interface estreita de DB — mesma doutrina de `AdminClient`/`ReactivityAdminClient`
 *  (narrow por consumidor, não `SupabaseClient` direto, pra ficar testável sem Postgres). */
export interface FollowupGateDb {
  /** Agentes publicados da org com `followup.enabled=true`, cada um com seus `flow_pointer_ids`. */
  loadEnabledPublishedFollowupAgents(orgId: string): Promise<EnabledFollowupAgent[]>;
}

/** Puro: agent_ids que armam este pointer — e, com `canalConversa`, que também atendem nele —, em ordem determinística (menor uuid primeiro). */
function agentsEnablingPointer(
  agents: EnabledFollowupAgent[],
  pointerId: string,
  canalConversa?: string | null,
): string[] {
  const canal = canalConversa ?? null;
  return agents
    .filter((a) => a.pointerIds.includes(pointerId))
    // Agente que não atende neste número não é candidato a um canal CONCRETO:
    // escolher "quem sobrou" é exatamente o defeito do #3852 (persona do número
    // errado). "Atende" é a LISTA — número próprio + roteadores ativos de que é
    // membro ou fallback (#3928); sem canal, a lista não filtra nada.
    .filter((a) => canal === null || (a.channelSessionIds ?? []).includes(canal))
    .map((a) => a.agentId)
    .sort();
}

/** Gate booleano: existe ao menos 1 agente publicado da org armando este pointer? */
export async function isPointerEnabledForAutomaticTrigger(
  db: FollowupGateDb,
  orgId: string,
  pointerId: string,
): Promise<boolean> {
  const agents = await db.loadEnabledPublishedFollowupAgents(orgId);
  return agentsEnablingPointer(agents, pointerId).length > 0;
}

/**
 * Qual agente ARMA este pointer — o agent_id a pinar no enrollment (persona +
 * exibição na fila).
 */
export async function resolveAgentForAutomaticTrigger(
  db: FollowupGateDb,
  orgId: string,
  pointerId: string,
  canalConversa?: string | null,
): Promise<string | null> {
  const agents = await db.loadEnabledPublishedFollowupAgents(orgId);
  return agentsEnablingPointer(agents, pointerId, canalConversa)[0] ?? null;
}

interface FollowupColumnShape {
  enabled?: unknown;
  flow_pointer_ids?: unknown;
}

/**
 * Canal (`conversations.channel_session_id`) — o número em que a conversa
 * aconteceu. É a chave do filtro do #3852:
 */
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
  const canal = (data as { channel_session_id?: string | null } | null)?.channel_session_id;
  return typeof canal === "string" && canal.length > 0 ? canal : null;
}

/**
 * Os números que os ROTEADORES ATIVOS da organização dão a cada agente — o
 * INVERSO de `palavrasDeQuemPodeAtender` …
 */
async function numerosDosRoteadores(
  admin: SupabaseClient,
  orgId: string,
  agentIds: readonly string[],
): Promise<Map<string, string[]>> {
  const porAgente = new Map<string, string[]>();
  const alvos = new Set(agentIds);
  const anota = (agentId: string | null, canal: string | null): void => {
    if (agentId === null || canal === null || !alvos.has(agentId)) return;
    const lista = porAgente.get(agentId) ?? [];
    if (!lista.includes(canal)) lista.push(canal);
    porAgente.set(agentId, lista);
  };

  const { data: roteadores, error: erroRoteadores } = await admin
    .from("ai_routers")
    .select("id, channel_session_id, fallback_agent_id")
    .eq("organization_id", orgId)
    .eq("is_active", true);
  if (erroRoteadores) throw new Error(`followup_gate_query_failed: ${erroRoteadores.message}`);

  const canalDoRoteador = new Map<string, string>();
  for (const r of (roteadores ?? []) as Array<{
    id: string;
    channel_session_id: string | null;
    fallback_agent_id: string | null;
  }>) {
    const canal = typeof r.channel_session_id === "string" && r.channel_session_id.length > 0 ? r.channel_session_id : null;
    if (canal === null) continue;
    canalDoRoteador.set(r.id, canal);
    anota(r.fallback_agent_id, canal);
  }
  const routerIds = [...canalDoRoteador.keys()];
  if (routerIds.length === 0) return porAgente;

  const { data: membros, error: erroMembros } = await admin
    .from("ai_router_members")
    .select("router_id, agent_id")
    .eq("organization_id", orgId)
    .in("router_id", routerIds);
  if (erroMembros) throw new Error(`followup_gate_query_failed: ${erroMembros.message}`);

  for (const m of (membros ?? []) as Array<{ router_id: string; agent_id: string }>) {
    anota(m.agent_id, canalDoRoteador.get(m.router_id) ?? null);
  }
  return porAgente;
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

      // Um agente tem no máximo 1 versão publicada; ainda assim agrego por
      // agent_id (defensivo) unindo os pointers habilitados.
      const byAgent = new Map<string, Set<string>>();
      // O número de cada agente vem da MESMA linha — nenhuma ida a mais ao banco.
      const canais = new Map<string, string[]>();
      for (const row of (data ?? []) as Array<{
        agent_id: string;
        followup: FollowupColumnShape | null;
        channel_session_id: string | null;
      }>) {
        const f = row.followup;
        if (!f || f.enabled !== true || !Array.isArray(f.flow_pointer_ids)) continue;
        if (typeof row.channel_session_id === "string" && row.channel_session_id.length > 0) {
          const doAgente = canais.get(row.agent_id) ?? [];
          if (!doAgente.includes(row.channel_session_id)) doAgente.push(row.channel_session_id);
          canais.set(row.agent_id, doAgente);
        }
        const set = byAgent.get(row.agent_id) ?? new Set<string>();
        for (const id of f.flow_pointer_ids) {
          if (typeof id === "string") set.add(id);
        }
        if (set.size > 0) byAgent.set(row.agent_id, set);
      }
      if (byAgent.size === 0) return [];

      const dosRoteadores = await numerosDosRoteadores(admin, orgId, [...byAgent.keys()]);
      return [...byAgent].map(([agentId, ids]) => ({
        agentId,
        pointerIds: [...ids],
        channelSessionIds: [...new Set([...(canais.get(agentId) ?? []), ...(dosRoteadores.get(agentId) ?? [])])],
      }));
    },
  };
}
