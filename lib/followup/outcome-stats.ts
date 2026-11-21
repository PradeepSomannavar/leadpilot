/**
 * Task 8.2 — agregação de outcomes de follow-up por fluxo (pointer+version),
 * org-scoped.
 */
import type pg from "pg";

export interface FlowOutcomeCounts {
  converted: number;
  replied: number;
  exhausted: number;
  opted_out: number;
  handoff: number;
  in_flight: number;
}

export interface FlowOutcomeStat {
  pointer_id: string;
  version_id: string;
  flow_name: string;
  counts: FlowOutcomeCounts;
  total: number;
  conversion_rate: number | null;
}

interface OutcomeStatRow {
  pointer_id: string;
  version_id: string;
  flow_name: string;
  total: string;
  converted: string;
  replied: string;
  exhausted: string;
  opted_out: string;
  handoff: string;
  in_flight: string;
  terminal: string;
}

export async function aggregateFollowupOutcomes(pool: pg.Pool, orgId: string): Promise<FlowOutcomeStat[]> {
  const { rows } = await pool.query<OutcomeStatRow>(
    `select
       e.pointer_id,
       e.version_id,
       p.name as flow_name,
       count(*) as total,
       count(*) filter (where e.outcome = 'converted') as converted,
       count(*) filter (where e.outcome = 'replied') as replied,
       count(*) filter (where e.outcome = 'exhausted') as exhausted,
       count(*) filter (where e.outcome = 'opted_out') as opted_out,
       count(*) filter (where e.outcome = 'handoff') as handoff,
       count(*) filter (where e.status in ('active', 'waiting_reply', 'dormente', 'paused_handoff', 'paused_manual', 'coletando')) as in_flight,
       count(*) filter (where e.status in ('completed', 'cancelled')) as terminal
     from followup_enrollments e
     join followup_flow_pointers p on p.id = e.pointer_id
     where e.organization_id = $1
     group by e.pointer_id, e.version_id, p.name
     order by p.name, e.version_id`,
    [orgId],
  );

  return rows.map((row) => {
    const converted = Number(row.converted);
    const terminal = Number(row.terminal);
    return {
      pointer_id: row.pointer_id,
      version_id: row.version_id,
      flow_name: row.flow_name,
      counts: {
        converted,
        replied: Number(row.replied),
        exhausted: Number(row.exhausted),
        opted_out: Number(row.opted_out),
        handoff: Number(row.handoff),
        in_flight: Number(row.in_flight),
      },
      total: Number(row.total),
      conversion_rate: terminal > 0 ? converted / terminal : null,
    };
  });
}
