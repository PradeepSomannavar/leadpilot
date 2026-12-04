import { calendarProtectionSupabase } from "@/lib/agenda/protecao-followup";
import type { SupabaseClient } from "@supabase/supabase-js";

import { buscaEmLotes } from "@/lib/supabase/em-lotes";

import { classifyRisk, resolveStageWindow, type RiskBucket } from "@/lib/leads/risk-radar";
import { sinceDoBucket } from "@/lib/leads/risk-since";





export interface EstadoCalculado {
  leadId: string;
  contactId: string | null;
  bucket: RiskBucket;
  since: Date;
  coldHours: number;
}

export interface ResultadoDoSeed {
  gravados: number;
  porBucket: Record<RiskBucket, number>;

  semRelogio: number;
  itemDeCaixaId: string | null;
}

interface LeadRow {
  id: string;
  stage_id: string;
  contact_id: string | null;
  last_activity_at: string | null;
  created_at: string | null;
}


export async function calculaBucketsAtuais(
  admin: SupabaseClient,
  organizationId: string,
  now: Date = new Date(),
): Promise<EstadoCalculado[]> {
  const { estados: states } = await collectEClassify(admin, organizationId, now);
  return states;
}

async function collectEClassify(
  admin: SupabaseClient,
  organizationId: string,
  now: Date,
): Promise<{ estados: EstadoCalculado[]; semRelogio: number }> {
  const { data: leadRows, error: leadErr } = await admin
    .from("crm_leads")
    .select("id, stage_id, contact_id, last_activity_at, created_at")
    .eq("organization_id", organizationId)
    .eq("status", "open");
  if (leadErr) throw new Error(`seed de risco: ${leadErr.message}`);
  const leads = (leadRows ?? []) as LeadRow[];

  const stageIds = [...new Set(leads.map((l) => l.stage_id).filter(Boolean))];
  const windowByStage = new Map<string, ReturnType<typeof resolveStageWindow>>();
  if (stageIds.length > 0) {
    const { data: stages } = await admin
      .from("crm_stages")
      .select("id, expected_duration_hours")
      .eq("organization_id", organizationId)
      .in("id", stageIds);
    for (const s of (stages ?? []) as Array<{ id: string; expected_duration_hours: number | null }>) {
      windowByStage.set(s.id, resolveStageWindow(s));
    }
  }



  const contactIds = [...new Set(leads.map((l) => l.contact_id).filter((c): c is string => !!c))];
  const followupByContact = new Set<string>();
  if (contactIds.length > 0) {


    const { data: jobs, error: jobsErr } = await buscaEmLotes(contactIds, (batch) =>
      admin
        .from("cron_jobs")
        .select("contact_id")
        .eq("organization_id", organizationId)
        .eq("kind", "at")
        .eq("enabled", true)
        .gt("next_run_at", now.toISOString())
        .in("contact_id", batch),
    );


    if (jobsErr) throw new Error(`seed de risco (follow-ups): ${jobsErr.message}`);
    for (const j of jobs as Array<{ contact_id: string }>) {
      followupByContact.add(j.contact_id);
    }
  }

  const calendar = await calendarProtectionSupabase(admin, organizationId, contactIds, now);
  if ([...calendar.values()].some(p => p.motivo === "leitura_indisponivel")) throw new Error("risk_agenda_indisponivel");
  const states: EstadoCalculado[] = [];
  let withoutClock = 0;

  for (const l of leads) {
    const clock = l.last_activity_at ?? l.created_at;
    if (!clock) {
      withoutClock += 1;
      continue;
    }
    const lastActivityAt = new Date(clock);
    const window = windowByStage.get(l.stage_id) ?? resolveStageWindow(null);
    const { bucket } = classifyRisk({
      lastActivityAt,
      now,
      inFlight: l.contact_id ? followupByContact.has(l.contact_id) : false,
      window,
      agenda: l.contact_id ? calendar.get(l.contact_id) : undefined,
    });
    states.push({
      leadId: l.id,
      contactId: l.contact_id,
      bucket,


      since: sinceDoBucket(bucket, lastActivityAt, window, now),
      coldHours: window.coldHours,
    });
  }
  return { estados: states, semRelogio: withoutClock };
}

export async function semeiaEstadosDeRisco(
  admin: SupabaseClient,
  organizationId: string,
  now: Date = new Date(),
): Promise<ResultadoDoSeed> {
  const { estados: states, semRelogio: withoutClock } = await collectEClassify(admin, organizationId, now);
  const byBucket: Record<RiskBucket, number> = { critico: 0, em_risco: 0, em_voo: 0, em_dia: 0 };
  for (const e of states) byBucket[e.bucket] += 1;
  const rows = states.map((e) => ({
    lead_id: e.leadId,
    organization_id: organizationId,
    bucket: e.bucket,
    since: e.since.toISOString(),
    cold_hours: e.coldHours,
  }));

  if (rows.length > 0) {


    const { error } = await admin
      .from("crm_lead_risk_states")
      .upsert(rows, { onConflict: "lead_id" });
    if (error) throw new Error(`risk seed (write): ${error.message}`);
  }

  const inRisk = byBucket.critico + byBucket.em_risco;


  await admin.rpc("emit_event", {
    p_event_type: "lead.risk_backlog_seeded",
    p_entity_kind: "organization",
    p_entity_id: organizationId,
    p_payload: { ...byBucket, sem_relogio: withoutClock, total: rows.length },
    p_metadata: { source: "lib/leads/risk-seed.ts" },
    p_organization_id: organizationId,
  });



  let itemOfBoxId: string | null = null;
  const { data: alreadyOpen } = await admin
    .from("agent_inbox_items")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("kind", "risk_backlog_seeded")
    .eq("status", "open")
    .maybeSingle();
  if (alreadyOpen) {
    itemOfBoxId = (alreadyOpen as { id: string }).id;
  } else if (inRisk > 0) {
    const { data: item } = await admin
      .from("agent_inbox_items")
      .insert({
        organization_id: organizationId,
        kind: "risk_backlog_seeded",
        severity: inRisk > 10 ? "warn" : "info",


        title: `Review ${inRisk} ${inRisk === 1 ? "stalled deal" : "stalled deals"} and decide which to close`,
        body:
          `${byBucket.critico} without a reply for a long time and ${byBucket.em_risco} cooling down. They were already like this before the system started tracking — which is why they show up together now, and not because something happened today. Closing what's dead is what makes the radar mean something again.`,
        ref_kind: "organization",
        ref_id: organizationId,
      })
      .select("id")
      .maybeSingle();
    itemOfBoxId = (item as { id: string } | null)?.id ?? null;
  }

  return { gravados: rows.length, porBucket: byBucket, semRelogio: withoutClock, itemDeCaixaId: itemOfBoxId };
}
