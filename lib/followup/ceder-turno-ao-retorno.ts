
import type pg from "pg";

import { agenteDoGatilhoAutomatico, noDeGatilhoDoGrafo } from "./agent-followup-gate";
import { triggerConfigSchema } from "./api-schemas";
import { flowGraphSchema } from "./graph-schema";
import { gapQualificaRetorno, segmentoCasa } from "./gap-de-retorno";
import { humanoNoComando, type EstadoDaConversaDeRetorno } from "./gatilho-retorno";

export interface PedidoDeCessao {
  organizationId: string;
  contactId: string;
  conversationId: string;
  messageId: string;
  agora?: Date;
}

interface ArmedPointer {
  id: string;
  active_version_id: string;
  threshold_minutes: number;
  segments: string[];
}

function tagsOf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((t): t is string => typeof t === "string");
}


export async function deveCederTurnoAoRetorno(
  pool: Pick<pg.Pool, "query">,
  request: PedidoDeCessao,
): Promise<boolean> {
  try {
    const { rows: pointerRows } = await pool.query<{
      id: string;
      active_version_id: string;
      trigger_config: unknown;
    }>(
      `select id, active_version_id, trigger_config
         from followup_flow_pointers
        where organization_id = $1
          and status = 'active'
          and active_version_id is not null
          and trigger_config->>'kind' = 'inbound_after_silence'`,
      [request.organizationId],
    );
    const pointers: ArmedPointer[] = [];
    for (const row of pointerRows) {
      const parsed = triggerConfigSchema.safeParse(row.trigger_config);
      if (!parsed.success || parsed.data.kind !== "inbound_after_silence") continue;
      pointers.push({
        id: row.id,
        active_version_id: row.active_version_id,
        threshold_minutes: parsed.data.params.threshold_minutes,
        segments: parsed.data.params.segments ?? [],
      });
    }
    if (pointers.length === 0) return false;

    const { rows: stateRows } = await pool.query<{
      is_group: boolean;
      assignee_kind: string | null;
      bot_silenced_until: string | null;
      is_blocked: boolean | null;
      force_human: boolean | null;
      tags: unknown;
    }>(
      `select c.is_group, c.assignee_kind, c.bot_silenced_until,
              ct.is_blocked, ct.force_human, ct.tags
         from conversations c
         join contacts ct
           on ct.organization_id = c.organization_id and ct.id = $3
        where c.organization_id = $1 and c.id = $2`,
      [request.organizationId, request.conversationId, request.contactId],
    );
    const raw = stateRows[0];
    if (!raw) return false;
    const state: EstadoDaConversaDeRetorno = {
      is_group: Boolean(raw.is_group),
      is_blocked: Boolean(raw.is_blocked),
      force_human: Boolean(raw.force_human),
      assignee_kind: raw.assignee_kind,
      bot_silenced_until: raw.bot_silenced_until,
      tags: tagsOf(raw.tags),
    };
    const now = request.agora ?? new Date();
    if (state.is_group || state.is_blocked || humanoNoComando(state, now)) return false;



    const { rows: enrolledByThis } = await pool.query(
      `select 1 from followup_enrollments e
         join followup_enrollment_events ev
           on ev.organization_id = e.organization_id and ev.enrollment_id = e.id
        where e.organization_id = $1 and e.contact_id = $2
          and ev.event_type = 'enrolled_by_inbound_after_silence'
          and ev.payload->>'message_id' = $3
        limit 1`,
      [request.organizationId, request.contactId, request.messageId],
    );
    if (enrolledByThis[0]) return true;


    const { rows: live } = await pool.query<{ pointer_id: string; nasceu_depois: boolean | null }>(
      `select e.pointer_id, e.started_at >= m.created_at as nasceu_depois
         from followup_enrollments e
         left join messages m
           on m.organization_id = e.organization_id and m.id = $3
        where e.organization_id = $1 and e.contact_id = $2
          and e.status in ('active','waiting_reply','paused_handoff','paused_manual')`,
      [request.organizationId, request.contactId, request.messageId],
    );
    const idsOfReturn = new Set(pointers.map((p) => p.id));
    if (live.some((v) => v.nasceu_depois === true && idsOfReturn.has(v.pointer_id))) return true;
    if (live[0]) return false;

    const { rows: previous } = await pool.query<{ sent_at: string | null }>(
      `select sent_at from messages
        where organization_id = $1 and contact_id = $2
          and direction = 'inbound' and id <> $3
        order by coalesce(sent_at, created_at) desc
        limit 1`,
      [request.organizationId, request.contactId, request.messageId],
    );
    const rawAt = previous[0]?.sent_at;
    const previousLocal = rawAt ? new Date(rawAt) : null;
    if (previousLocal && Number.isNaN(previousLocal.getTime())) return false;

    const { rows: graphs } = await pool.query<{ id: string; graph: unknown }>(
      `select id, graph from followup_flow_versions
        where organization_id = $1 and id = any($2::uuid[])`,
      [request.organizationId, [...new Set(pointers.map((p) => p.active_version_id))]],
    );
    const requestsAgentByVersion = new Map<string, boolean>();
    for (const row of graphs) {
      const parsed = flowGraphSchema.safeParse(row.graph);
      if (!parsed.success) continue;
      const inValue = noDeGatilhoDoGrafo(parsed.data);
      if (inValue) requestsAgentByVersion.set(row.id, inValue.pedeAgente);
    }

    const { rows: versions } = await pool.query<{
      agent_id: string;
      followup: { enabled?: unknown; flow_pointer_ids?: unknown } | null;
    }>(
      `select agent_id, followup from ai_agent_versions
        where organization_id = $1 and status = 'published'`,
      [request.organizationId],
    );


    const agentByPointer = new Map<string, string>();
    for (const v of versions) {
      const f = v.followup;
      if (!f || f.enabled !== true || !Array.isArray(f.flow_pointer_ids)) continue;
      for (const id of f.flow_pointer_ids) {
        if (typeof id === "string" && !agentByPointer.has(id)) agentByPointer.set(id, v.agent_id);
      }
    }

    for (const pointer of pointers) {
      if (!gapQualificaRetorno(previousLocal, now, pointer.threshold_minutes)) continue;
      if (!segmentoCasa(pointer.segments, state.tags)) continue;

      const requestsAgent = requestsAgentByVersion.get(pointer.active_version_id);
      if (requestsAgent === undefined) continue;
      const { barrado: blocked } = agenteDoGatilhoAutomatico(
        agentByPointer.get(pointer.id) ?? null,
        requestsAgent,
      );
      if (blocked) continue;
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
