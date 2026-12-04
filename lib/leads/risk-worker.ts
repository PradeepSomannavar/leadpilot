import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";

import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { registraFalhaDeAtividade } from "@/lib/leads/activity-write-failure";
import { calculaBucketsAtuais, type EstadoCalculado } from "@/lib/leads/risk-seed";
import { propoeReativacao } from "@/lib/leads/reactivation";
import type { RiskBucket } from "@/lib/leads/risk-radar";
import type { ActivityType } from "@/lib/leads/activity-vocabulary";



export interface ResultadoDaObservacao {
  avaliados: number;
  travessias: number;
  esfriaram: number;
  reativaram: number;

  silenciosas: number;
  falhasDeAtividade: number;

  propostas: number;

  falhasDeGravacao: number;
}


function narrate(
  of: RiskBucket | null,
  to: RiskBucket,
): { tipo: ActivityType; reason: string } | null {
  if (of === to) return null;
  if (to === "em_risco" && (of === "em_dia" || of === null)) {
    return { tipo: "lead_cooled", reason: "No response past this stage's deadline" };
  }
  if (to === "critico") {


    return { tipo: "lead_cooled", reason: "Stalled for a long time — no response" };
  }
  if (to === "em_dia" && of !== null && of !== "em_dia") {
    return { tipo: "lead_reactivated", reason: "Started moving again" };
  }
  return null;
}

interface StoredState {
  lead_id: string;
  bucket: RiskBucket;
}

export async function observaTravessias(
  admin: SupabaseClient,
  organizationId: string,
  now: Date = new Date(),
): Promise<ResultadoDaObservacao> {
  const currentItems = await calculaBucketsAtuais(admin, organizationId, now);

  const { data: stored, error } = await admin
    .from("crm_lead_risk_states")
    .select("lead_id, bucket")
    .eq("organization_id", organizationId);
  if (error) throw new Error(`observador de risco: ${error.message}`);
  const previous = new Map<string, RiskBucket>(
    ((stored ?? []) as StoredState[]).map((g) => [g.lead_id, g.bucket]),
  );

  const r: ResultadoDaObservacao = {
    avaliados: currentItems.length,
    travessias: 0,
    esfriaram: 0,
    reativaram: 0,
    silenciosas: 0,
    falhasDeAtividade: 0,
    propostas: 0,
    falhasDeGravacao: 0,
  };

  for (const e of currentItems) {
    const of = previous.get(e.leadId) ?? null;
    if (of === e.bucket) continue;
    r.travessias += 1;

    const row = narrate(of, e.bucket);
    const { error: upErr } = await admin.from("crm_lead_risk_states").upsert(
      {
        lead_id: e.leadId,
        organization_id: organizationId,
        bucket: e.bucket,
        since: e.since.toISOString(),


        cold_hours: e.coldHours,
      },
      { onConflict: "lead_id" },
    );
    if (upErr) {

      r.falhasDeGravacao += 1;
      logger.error("risco.gravacao_falhou", {
        organizationId,
        leadId: e.leadId,
        bucket: e.bucket,
        motivo: upErr.message,
      });
      continue;
    }

    if (!row) {
      r.silenciosas += 1;
      continue;
    }
    if (row.tipo === "lead_cooled") {
      r.esfriaram += 1;


      const proposal = await propoeReativacao(admin, {
        organizationId,
        leadId: e.leadId,
        coldHours: e.coldHours,
        now,
      });
      if (proposal) r.propostas += 1;
    } else r.reativaram += 1;

    const activity = await emitLeadActivity(admin, {
      organizationId,
      leadId: e.leadId,
      contactId: e.contactId,
      type: row.tipo,
      sourceModule: "crm",
      sourceId: e.leadId,


      actor: { type: "webhook_source", id: "risk-worker" },


      reason: row.reason,
      payload: { de: of, para: e.bucket, cold_hours: e.coldHours },
    });
    if (!activity.ok) {


      r.falhasDeAtividade += 1;
      await registraFalhaDeAtividade(admin, {
        organizationId,
        leadId: e.leadId,
        tipo: row.tipo,
        origem: "lib/leads/risk-worker.observaTravessias",
        erro: activity.error,
      });
    }
  }

  return r;
}

export type { EstadoCalculado };
