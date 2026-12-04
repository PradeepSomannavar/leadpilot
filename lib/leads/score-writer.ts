import { calendarProtectionPg } from "@/lib/agenda/protecao-followup";
import { calculaScore, type SinaisDoLead } from "@/lib/leads/score-formula";
import { classifyRisk, resolveStageWindow } from "@/lib/leads/risk-radar";
import type { Queryable } from "@/lib/agent-engine/queue/queue";


export interface ResultadoDaEscrita {
  leadId: string;
  gravou: boolean;

  motivo?: string;
}

export async function recalculaScoreDoLead(
  db: Queryable,
  organizationId: string,
  leadId: string,
  now = new Date(),
): Promise<ResultadoDaEscrita> {
  const { rows } = await db.query<{
    status: "open" | "won" | "lost";
    contact_id: string | null;
    last_activity_at: string | null;
    created_at: string;
    expected_duration_hours: number | null;
    qualification: Record<string, unknown> | null;
    checkpoint_id: string | null;
    commitments: string[] | null;
    objections: string[] | null;
    band_anterior: "frio" | "morno" | "quente" | null;
  }>(
    `select l.status, l.contact_id, l.last_activity_at::text, l.created_at::text,
            s.expected_duration_hours,
            ls.qualification,
            ck.id as checkpoint_id, ck.commitments, ck.objections,
            sc.ai_probability_band as band_anterior
       from crm_leads l
       left join crm_stages s on s.id = l.stage_id
       left join lead_state ls
              on ls.contact_id = l.contact_id and ls.organization_id = l.organization_id
       left join lateral (
         select c.id, c.commitments, c.objections
           from lead_checkpoints c
          where c.contact_id = l.contact_id and c.organization_id = l.organization_id
          order by c.seq desc
          limit 1
       ) ck on true
       left join crm_lead_scores sc on sc.lead_id = l.id
      where l.organization_id = $1 and l.id = $2`,
    [organizationId, leadId],
  );
  const lead = rows[0];
  if (!lead) return { leadId, gravou: false, motivo: "lead_inexistente" };



  const reference = lead.last_activity_at ?? lead.created_at;
  const calendar = lead.contact_id ? await calendarProtectionPg(db, organizationId, lead.contact_id, now) : undefined;
  if (calendar?.motivo === "leitura_indisponivel") return { leadId, gravou: false, motivo: "agenda_indisponivel" };
  const risk = classifyRisk({
    agenda: calendar,
    lastActivityAt: new Date(reference),
    now: now,
    inFlight: false,
    window: resolveStageWindow({ expected_duration_hours: lead.expected_duration_hours }),
  }).bucket;

  const signals: SinaisDoLead = {
    commitments: lead.commitments ?? [],
    objections: lead.objections ?? [],
    checkpointId: lead.checkpoint_id,
    qualification: lead.qualification ?? {},
    risco: risk,
    status: lead.status,
    bandAnterior: lead.band_anterior,
  };

  const calculated = calculaScore(signals);

  if (calculated.score === null || calculated.band === null) {


    await db.query(
      `update crm_lead_scores
          set ai_probability = null, ai_probability_reason = null,
              ai_probability_evidence = '{}'::jsonb, ai_probability_at = null,
              ai_probability_band = null, ai_probability_band_since = null,
              updated_at = now()
        where organization_id = $1 and lead_id = $2`,
      [organizationId, leadId],
    );
    return { leadId, gravou: false, motivo: calculated.semSinal ?? "sem_score" };
  }



  await db.query(
    `insert into crm_lead_scores (
       lead_id, organization_id, ai_probability, ai_probability_reason,
       ai_probability_evidence, ai_probability_at, ai_probability_band,
       ai_probability_band_since, updated_at
     ) values ($1, $2, $3, $4, $5::jsonb, now(), $6, now(), now())
     on conflict (lead_id) do update
       set ai_probability = excluded.ai_probability,
           ai_probability_reason = excluded.ai_probability_reason,
           ai_probability_evidence = excluded.ai_probability_evidence,
           ai_probability_at = excluded.ai_probability_at,
           ai_probability_band = excluded.ai_probability_band,
           ai_probability_band_since = case
             when crm_lead_scores.ai_probability_band is distinct from excluded.ai_probability_band
             then now() else crm_lead_scores.ai_probability_band_since end,
           updated_at = now()`,
    [
      leadId,
      organizationId,
      calculated.score,
      calculated.reason,
      JSON.stringify(calculated.evidence),
      calculated.band,
    ],
  );
  return { leadId, gravou: true };
}
