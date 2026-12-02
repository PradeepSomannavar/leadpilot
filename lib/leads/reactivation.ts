import type { SupabaseClient } from "@supabase/supabase-js";

import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { registraFalhaDeAtividade } from "@/lib/leads/activity-write-failure";




export interface PropostaCriada {
  id: string;
  leadId: string;
  expiresAt: Date;
}


export async function propoeReativacao(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    leadId: string;

    coldHours: number;
    now?: Date;
  },
): Promise<PropostaCriada | null> {
  const now = input.now ?? new Date();
  const expiresAt = new Date(now.getTime() + input.coldHours * 3_600_000);


  const { data: target } = await admin
    .from("crm_leads")
    .select("contact_id")
    .eq("id", input.leadId)
    .maybeSingle();
  if (!(target as { contact_id: string | null } | null)?.contact_id) return null;

  const { data: live } = await admin
    .from("crm_lead_reactivations")
    .select("id")
    .eq("lead_id", input.leadId)
    .eq("status", "pending")
    .maybeSingle();
  if (live) return null;

  const { data, error } = await admin
    .from("crm_lead_reactivations")
    .insert({
      lead_id: input.leadId,
      organization_id: input.organizationId,
      expires_at: expiresAt.toISOString(),
    })
    .select("id")
    .maybeSingle();


  if (error || !data) return null;



  return { id: (data as { id: string }).id, leadId: input.leadId, expiresAt };
}

export interface ResultadoDoVencimento {
  vencidas: number;
  itensDeCaixa: number;
  falhasDeAtividade: number;
}

interface ExpiredProposal {
  id: string;
  lead_id: string;
  organization_id: string;
  expires_at: string;
  crm_leads: { title: string; contact_id: string | null } | null;
}


export async function venceReativacoes(
  admin: SupabaseClient,
  organizationId: string,
  now: Date = new Date(),
): Promise<ResultadoDoVencimento> {
  const { data, error } = await admin
    .from("crm_lead_reactivations")
    .select("id, lead_id, organization_id, expires_at, crm_leads(title, contact_id)")
    .eq("organization_id", organizationId)
    .eq("status", "pending")
    .lt("expires_at", now.toISOString());
  if (error) throw new Error(`reactivation due date: ${error.message}`);

  const expiredItems = (data ?? []) as unknown as ExpiredProposal[];
  const r: ResultadoDoVencimento = { vencidas: 0, itensDeCaixa: 0, falhasDeAtividade: 0 };
  if (expiredItems.length === 0) return r;

  for (const p of expiredItems) {


    const { error: upErr } = await admin
      .from("crm_lead_reactivations")
      .update({ status: "expired", decided_at: now.toISOString() })
      .eq("id", p.id)
      .eq("status", "pending");
    if (upErr) continue;
    r.vencidas += 1;

    const activity = await emitLeadActivity(admin, {
      organizationId,
      leadId: p.lead_id,
      contactId: p.crm_leads?.contact_id ?? null,
      type: "reactivation_expired",
      sourceModule: "crm",
      sourceId: p.lead_id,
      actor: { type: "webhook_source", id: "reactivation-watcher" },


      reason: "The suggestion to resume contact expired without a decision",
      payload: { proposta_id: p.id, expires_at: p.expires_at },
    });
    if (!activity.ok) {
      r.falhasDeAtividade += 1;
      await registraFalhaDeAtividade(admin, {
        organizationId,
        leadId: p.lead_id,
        tipo: "reactivation_expired",
        origem: "lib/leads/reactivation.venceReativacoes",
        erro: activity.error,
      });
    }
  }

  if (r.vencidas > 0) {


    const { data: alreadyOpen } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("kind", "reactivation_expired")
      .eq("status", "open")
      .maybeSingle();
    if (!alreadyOpen) {
      const { data: item } = await admin
        .from("agent_inbox_items")
        .insert({
          organization_id: organizationId,
          kind: "reactivation_expired",
          severity: "warn",
          title: `Decide on ${r.vencidas} ${r.vencidas === 1 ? "negócio parado" : "negócios parados"} — the suggestion to re-engage expired`,
          body:
            `${r.vencidas === 1 ? "A deal cooled down" : `${r.vencidas} deals cooled down`} and the suggestion to get back in touch got no response by the deadline. They left the board so they don't look like they're in progress. Re-engage or close — both are decisions; leaving it as it is is the only one that isn't.`,
          ref_kind: "organization",
          ref_id: organizationId,
        })
        .select("id")
        .maybeSingle();
      if (item) r.itensDeCaixa = 1;
    }
  }

  return r;
}
