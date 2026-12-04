/** GET /api/v1/leads/proposals — the AI's next actions, as a list. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import type { LeadCandidate } from "@/lib/leads/active-lead";
import { roteiaProximasAcoes, type EstadoDoContato } from "@/lib/leads/next-action";
import { createClient } from "@/lib/supabase/server";
import { requireAuth } from "@/lib/auth/server";
import { apiActiveOrganization } from "@/lib/auth/require-role";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { traduzir } from "@/lib/i18n/dicionario";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";

export const dynamic = "force-dynamic";

/** How many past decisions the tab shows. History is context, not an archive. */
const HISTORY_LIMIT = 50;

export interface PropostaPendente {
  lead_id: string;
  lead_title: string;
  stage_name: string | null;
  contact_name: string | null;
  next_action: string;
  /** Proposal identity — sent in the decision POST as an optimistic lock. */
  seq: number;
  proposed_at: string;
}

export interface DecisaoPassada {
  activity_id: string;
  lead_id: string;
  lead_title: string;
  decision: "approve" | "dismiss";
  next_action: string;
  decided_by: string | null;
  decided_at: string;
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  void req;

  const user = await requireAuth();
  const active = await apiActiveOrganization(user, requestId);
  if (!active.ok) return active.response;
  const activeOrg = active.org;
  if (!activeOrg) {
    return fail("forbidden", traduzir("no active organization", user.idioma), 403, { requestId });
  }
  const orgId = activeOrg.orgId;
  const supabase = await createClient();

  // ── PENDING ─────────────────────────────────────────────────────────────
  const [{ data: states, error: statesError }, { data: candidates, error: candErr }] =
    await Promise.all([
      supabase
        .from("lead_state")
        .select("contact_id, next_action, next_action_seq, updated_at")
        .eq("organization_id", orgId)
        .not("next_action", "is", null),
      supabase
        .from("crm_leads")
        .select(
          "id, organization_id, pipeline_id, status, last_activity_at, created_at, contact_id",
        )
        .eq("organization_id", orgId)
        .eq("status", "open"),
    ]);
  if (statesError) return fail("internal", statesError.message, 500, { requestId });
  if (candErr) return fail("internal", candErr.message, 500, { requestId });

  const { porLead: byLead } = roteiaProximasAcoes(
    (states ?? []) as EstadoDoContato[],
    (candidates ?? []) as Array<LeadCandidate & { contact_id: string | null }>,
  );

  // Ambiguous proposals DON'T enter this list: they already appear in the alerts box,
  // and repeating them here would make the same case demand action in two places.
  const leadIds = [...byLead.keys()];
  const pending: PropostaPendente[] = [];

  if (leadIds.length > 0) {
    const { data: leads, error: leadsErr } = await supabase
      .from("crm_leads")
      .select("id, title, contact_id, crm_stages!crm_leads_stage_id_fkey(name), contacts(name, display_name)")
      .eq("organization_id", orgId)
      .in("id", leadIds);
    if (leadsErr) return fail("internal", leadsErr.message, 500, { requestId });

    for (const l of (leads ?? []) as unknown as Array<{
      id: string;
      title: string | null;
      crm_stages: { name: string | null } | null;
      contacts: { name: string | null; display_name: string | null } | null;
    }>) {
      const proposal = byLead.get(l.id);
      if (!proposal) continue;
      pending.push({
        lead_id: l.id,
        lead_title: l.title ?? traduzir("(untitled)", user.idioma),
        stage_name: l.crm_stages?.name ?? null,
        contact_name: nomeDoContato(l.contacts),
        next_action: proposal.label,
        seq: proposal.seq,
        proposed_at: proposal.proposed_at,
      });
    }
    // Oldest first: the one waiting longest is most at risk of going stale,
    // and it belongs at the top.
    pending.sort((a, b) => a.proposed_at.localeCompare(b.proposed_at));
  }

  // History PROVES that dismissal became a record. Without it, the tab
  // would show only what remains undecided, making dismissal look like absence …
  const { data: decided, error: decErr } = await supabase
    .from("crm_lead_activities")
    .select("id, lead_id, type, payload, performed_at, performed_by_user_id, crm_leads(title)")
    .eq("organization_id", orgId)
    .in("type", ["next_action_approved", "next_action_dismissed"])
    .order("performed_at", { ascending: false })
    .limit(HISTORY_LIMIT);
  if (decErr) return fail("internal", decErr.message, 500, { requestId });

  const rows = (decided ?? []) as unknown as Array<{
    id: string;
    lead_id: string | null;
    type: string;
    payload: { next_action?: string } | null;
    performed_at: string;
    performed_by_user_id: string | null;
    crm_leads: { title: string | null } | null;
  }>;

  // THE NAME OF WHO DECIDED comes from Auth metadata — there is no `profiles`
  // table in this schema, and the team route (`/api/v1/team`) resolves it …
  const userIds = [
    ...new Set(rows.map((d) => d.performed_by_user_id).filter((u): u is string => !!u)),
  ];
  const names = await nomesDosAtendentes(orgId, userIds);

  const history: DecisaoPassada[] = rows.map((d) => ({
    activity_id: d.id,
    lead_id: d.lead_id ?? "",
    lead_title: d.crm_leads?.title ?? traduzir("(deal removed)", user.idioma),
    decision: d.type === "next_action_approved" ? "approve" : "dismiss",
    next_action: d.payload?.next_action ?? "",
    decided_by: d.performed_by_user_id ? (names.get(d.performed_by_user_id) ?? null) : null,
    decided_at: d.performed_at,
  }));

  return ok({ pending: pending, history: history }, { requestId });
}
