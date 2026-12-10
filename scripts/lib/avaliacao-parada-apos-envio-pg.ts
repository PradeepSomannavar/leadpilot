



import type pg from "pg";

import { cancelCallback } from "@/lib/followup/return";
import { criaRetornoDbPg } from "@/lib/followup/postgres-return";

import { batchPattern, type BatchSpend } from "./avaliacao-parada-apos-envio";

export const AGENT_NAME = "Avaliação da parada após envio";





export async function batchSpend(pool: pg.Pool, batch: number, since: Date, session: string): Promise<BatchSpend> {
  const { rows } = await pool.query<{ centavos: number; cegas: number }>(
    `select coalesce(sum(lc.cost_cents), 0)::float8 as centavos,
            (count(*) filter (where coalesce(lc.input_tokens, 0) + coalesce(lc.output_tokens, 0) > 0
                                and coalesce(lc.cost_cents, 0) = 0))::int as cegas
       from llm_calls lc
       left join contacts c on c.id = lc.contact_id
      where (c.id is not null and regexp_replace(c.phone_number, '\\D', '', 'g') ~ $1)
         or (lc.contact_id is null and lc.created_at >= $2
             and lc.agent_id in (select a.id from ai_agents a
                                   join channel_sessions s on s.organization_id = a.organization_id
                                  where s.waha_session_name = $3 and a.name = $4))`,
    [batchPattern(batch), since, session, AGENT_NAME],
  );
  return { centavos: rows[0]?.centavos ?? 0, chamadasCegas: rows[0]?.cegas ?? 0 };
}

export const CANCELLATION_REASON = "avaliação da parada: retorno de contato de teste, cancelado pelo roteiro";





export async function cancelBatchFollowUps(pool: pg.Pool, batchLocal: number, now: Date): Promise<number> {
  const { rows } = await pool.query<{ id: string; organization_id: string }>(
    `select j.id, j.organization_id
       from cron_jobs j
       join contacts c on c.id = j.contact_id and c.organization_id = j.organization_id
      where j.kind = 'at' and j.job_kind = 'followup_turn' and j.enabled
        and regexp_replace(c.phone_number, '\\D', '', 'g') ~ $1`,
    [batchPattern(batchLocal)],
  );
  const db = criaRetornoDbPg(pool);
  let canceled = 0;
  for (const r of rows) {
    const done = await cancelCallback(db, { agora: now }, { orgId: r.organization_id, retornoId: r.id }, { motivo: CANCELLATION_REASON });
    if (done.ok) canceled += 1;
  }
  return canceled;
}
