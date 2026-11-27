import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import type { SupabaseClient } from "@supabase/supabase-js";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { registraFalhaDeAtividade } from "@/lib/leads/activity-write-failure";
import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** PERSONAL CONTACT — mark and unmark (spec 21, slice 1). */

interface MarkingEffects {
  followups_cancelados: number;
  retornos_cancelados: number;
  campanha_saidas: number;
  prospeccao_pulada: number;
  conversas_fechadas: number;
  /** Previously ingested RAG chunks removed when the contact is marked personal (#2394). */
  trechos_de_rag_removidos: number;
}

const NO_EFFECTS: MarkingEffects = {
  followups_cancelados: 0,
  retornos_cancelados: 0,
  campanha_saidas: 0,
  prospeccao_pulada: 0,
  conversas_fechadas: 0,
  trechos_de_rag_removidos: 0,
};

/** The contact's open deal, used to anchor the timeline. */
async function findOpenContactDeal(
  admin: SupabaseClient,
  orgId: string,
  contactId: string,
): Promise<string | null> {
  const { data: candidates } = await admin
    .from("crm_leads")
    .select("id, organization_id, pipeline_id, status, last_activity_at, created_at")
    .eq("organization_id", orgId)
    .eq("contact_id", contactId);
  const { data: defaultPipeline } = await admin
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", orgId)
    .eq("is_default", true)
    .eq("is_archived", false)
    .limit(1)
    .maybeSingle();
  const resolvedLead = resolveActiveLeadForContact((candidates ?? []) as LeadCandidate[], {
    defaultPipelineId: (defaultPipeline as { id: string } | null)?.id ?? null,
  });
  return resolvedLead.routed ? resolvedLead.leadId : null;
}

/** The timeline entry can fail without interrupting the operation, but the failure is counted. */
async function recordTimelineEntry(
  admin: SupabaseClient,
  entrada: {
    orgId: string;
    contactId: string;
    leadId: string;
    tipo: "contact_marked_personal" | "contact_unmarked_personal";
    motivo: string;
    atorUserId: string;
    requestId: string;
    origem: string;
  },
): Promise<void> {
  const activity = await emitLeadActivity(admin, {
    organizationId: entrada.orgId,
    leadId: entrada.leadId,
    contactId: entrada.contactId,
    type: entrada.tipo,
    sourceModule: "crm",
    sourceId: entrada.leadId,
    actor: { type: "user", id: entrada.atorUserId },
    reason: entrada.motivo,
    payload: { origem: entrada.origem },
  });
  if (!activity.ok) {
    await registraFalhaDeAtividade(admin, {
      organizationId: entrada.orgId,
      leadId: entrada.leadId,
      tipo: entrada.tipo,
      origem: entrada.origem,
      erro: activity.error,
      requestId: entrada.requestId,
    });
  }
}

export async function POST(_req: NextRequest, ctx: Context): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  // Only managers and owners can mark contacts (spec decision 1). Agents get 403
  // because they must NOT be able to hide conversations from the team.
  const authz = await requireRole("manager", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  if (!z.uuid().safeParse(id).success) {
    return fail("validation_failed", t("Invalid contact."), 422, { requestId });
  }

  const admin = createAdminClient();
  // The admin client bypasses RLS, so an explicit organization filter is
  // required (CLAUDE.md, anti-pattern 10).
  const { data: contact, error: readError } = await admin
    .from("contacts")
    .select("id, display_name, is_personal")
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (readError) {
    return fail("internal_error", t("Could not mark the contact as personal."), 500, {
      requestId,
    });
  }
  if (!contact) return fail("not_found", t("Contact not found."), 404, { requestId });

  // Idempotent for the audit trail, not for the effects: an already-personal
  // contact generates no new audit or timeline entry (retelling the story on every click …
  const wasPersonal = (contact as { is_personal?: boolean }).is_personal === true;

  let marked = contact as { id: string; display_name: string | null; is_personal: boolean };
  if (!wasPersonal) {
    const { data, error: updateError } = await admin
      .from("contacts")
      .update({ is_personal: true })
      .eq("organization_id", authz.org.orgId)
      .eq("id", id)
      .select("id, display_name, is_personal")
      .maybeSingle();
    if (updateError || !data) {
      return fail("internal_error", t("Could not mark the contact as personal."), 500, {
        requestId,
      });
    }
    marked = data as typeof marked;
  }

  const effects: MarkingEffects = { ...NO_EFFECTS };
  const orgId = authz.org.orgId;
  const now = new Date().toISOString();

  // Resolve the open deal BEFORE applying effects. The audit for one-off callbacks
  // carries the `lead_id` (same contract as the promise cancellation route) …
  const leadId = await findOpenContactDeal(admin, orgId, id);

  // 2) Follow-ups: stop all, as when blocking — active, dormant, and collecting
  // (the same statuses as `STATUS_ALCANCADOS_PELO_OPT_OUT`, `lib/followup/reactivity.ts`). …
  const { data: enrollments } = await admin
    .from("followup_enrollments")
    .select("id, status, current_node_id")
    .eq("organization_id", orgId)
    .eq("contact_id", id)
    .in("status", ["active", "waiting_reply", "paused_handoff", "dormente", "coletando"]);
  for (const e of (enrollments ?? []) as Array<{ id: string; status: string; current_node_id: string }>) {
    const { error: cancelError } = await admin
      .from("followup_enrollments")
      .update({
        status: "cancelled",
        outcome: "opted_out",
        cancel_reason: "pessoal",
        next_eval_at: null,
        claimed_until: null,
        completed_at: now,
        updated_at: now,
      })
      .eq("organization_id", orgId)
      .eq("id", e.id);
    if (cancelError) {
      return fail("internal_error", t("Could not mark the contact as personal."), 500, {
        requestId,
      });
    }
    await admin.from("followup_enrollment_events").insert({
      organization_id: orgId,
      enrollment_id: e.id,
      node_id: e.current_node_id,
      event_type: "cancelled_personal",
      payload: { reason: "pessoal", via: "contato_pessoal" },
    });
    await audit({
      action: "followup_enrollment.cancelled",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "followup_enrollment",
      resourceId: e.id,
      requestId,
      metadata: { previous_status: e.status, cancel_reason: "pessoal", via: "contato_pessoal" },
    });
    effects.followups_cancelados += 1;
  }

  // 3) One-off callbacks (`cron_jobs`, promises): cancel pending jobs so they
  // cannot fire later.
  const { data: callbacks } = await admin
    .from("cron_jobs")
    .select("id")
    .eq("organization_id", orgId)
    .eq("contact_id", id)
    .eq("kind", "at")
    .eq("job_kind", "followup_turn")
    .eq("enabled", true)
    .is("cancelled_at", null);
  for (const r of (callbacks ?? []) as Array<{ id: string }>) {
    const { data: canceledJobs, error: callbackError } = await admin
      .from("cron_jobs")
      .update({
        enabled: false,
        cancelled_at: now,
        cancel_reason: "Contact marked as personal",
        updated_at: now,
      })
      .eq("organization_id", orgId)
      .eq("id", r.id)
      .eq("enabled", true)
      .select("id");
    if (callbackError) {
      return fail("internal_error", t("Could not mark the contact as personal."), 500, {
        requestId,
      });
    }
    if ((canceledJobs ?? []).length === 0) continue; // Lost the race: cron fired between the read and write.
    await audit({
      action: "followup.cancelled",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "cron_job",
      resourceId: r.id,
      requestId,
      metadata: { actor_type: "user", via: "contato_pessoal", contact_id: id, lead_id: leadId },
    });
    effects.retornos_cancelados += 1;
  }

  // 4) Leave campaigns with a DISTINCT status and reason (D7): `personal` +
  // `contato_pessoal`, never `opted_out`, so the opt-out rate stays unchanged. …
  const { data: campaignExits, error: campaignError } = await admin
    .from("campaign_recipients")
    .update({
      status: "personal",
      eligibility_status: "excluded",
      exclusion_reason: "contato_pessoal",
    })
    .eq("organization_id", orgId)
    .eq("contact_id", id)
    .in("status", ["pending", "queued", "sent", "delivered", "read", "replied"])
    .select("id");
  if (campaignError) {
    return fail("internal_error", t("Could not mark the contact as personal."), 500, {
      requestId,
    });
  }
  effects.campanha_saidas = (campaignExits ?? []).length;

  // 5) Skip prospecting with a DISTINCT reason: records `skipped` for another
  // reason are not restored by operator rescheduling (`lib/prospecting/store.ts`), so the …
  const { data: skippedCandidates, error: prospectingError } = await admin
    .from("prospecting_candidates")
    .update({ status: "skipped", error: "contato_pessoal", updated_at: now })
    .eq("organization_id", orgId)
    .eq("contact_id", id)
    .in("status", ["new", "queued"])
    .select("id");
  if (prospectingError) {
    return fail("internal_error", t("Could not mark the contact as personal."), 500, {
      requestId,
    });
  }
  effects.prospeccao_pulada = (skippedCandidates ?? []).length;

  // 6) For each open conversation: unassign the agent AND close it.
  const { data: openConversations } = await admin
    .from("conversations")
    .select("id, status, assigned_to_user_id")
    .eq("organization_id", orgId)
    .eq("contact_id", id)
    .in("status", ["open", "pending", "claimed", "ai_handling"]);
  for (const conv of (openConversations ?? []) as Array<{ id: string; assigned_to_user_id: string | null }>) {
    const { data: unassigned, error: unassignError } = await admin.rpc("fn_conversation_assign", {
      p_organization_id: orgId,
      p_conversation_id: conv.id,
      p_to_user_id: null as unknown as string,
      p_reason: "release",
      p_enforce_expected: false,
    });
    if (unassignError) {
      return fail("internal_error", t("Could not mark the contact as personal."), 500, {
        requestId,
      });
    }
    if (!unassigned || (unassigned as unknown[]).length === 0) continue; // The conversation disappeared between read and write.
    const { error: closeError } = await admin.rpc("fn_service_status", {
      p_org: orgId,
      p_conversation: conv.id,
      p_status: "closed",
    });
    if (closeError) {
      return fail("internal_error", t("Could not mark the contact as personal."), 500, {
        requestId,
      });
    }
    await audit({
      action: "conversation.released",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "conversation",
      resourceId: conv.id,
      requestId,
      metadata: { via: "contato_pessoal" },
    });
    await audit({
      action: "conversation.closed",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "conversation",
      resourceId: conv.id,
      requestId,
      metadata: { via: "contato_pessoal" },
    });
    effects.conversas_fechadas += 1;
  }

  // 7) RAG (spec 21, step 9 + issue #2394): clearing `usable_for_rag` only prevents
  // FUTURE ingestion of these conversations (the new batch also excludes personal contacts in the …
  const { error: ragError } = await admin
    .from("conversations")
    .update({ usable_for_rag: false })
    .eq("organization_id", orgId)
    .eq("contact_id", id);
  if (ragError) {
    return fail("internal_error", t("Could not mark the contact as personal."), 500, {
      requestId,
    });
  }

  const { data: removedChunks, error: chunkError } = await admin.rpc(
    "fn_contato_pessoal_remove_trechos_do_rag",
    { p_org: orgId, p_contact: id },
  );
  if (chunkError) {
    return fail("internal_error", t("Could not mark the contact as personal."), 500, {
      requestId,
    });
  }
  effects.trechos_de_rag_removidos = (removedChunks as number | null) ?? 0;

  if (wasPersonal) {
    return ok({ contact: marked, effects: effects }, { requestId });
  }

  // 7) Mirrors the unblock audit (`unblock/route.ts`): same `resourceType` and
  // same `contact_id` in metadata.
  await audit({
    action: "contact.marked_personal",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "contact",
    resourceId: id,
    requestId,
    metadata: { contact_id: id, origem: "tela_do_contato", ...effects },
  });

  if (leadId) {
    await recordTimelineEntry(admin, {
      orgId: authz.org.orgId,
      contactId: id,
      leadId,
      tipo: "contact_marked_personal",
      motivo: "Contact marked as personal by the team",
      atorUserId: authz.user.id,
      requestId,
      origem: "contacts/[id]/personal.POST",
    });
  }
  // Without an open deal, audit only (D6). The filtered read hides the
  // conversation from the inbox (slice 2), but its history stays in the database.

  return ok({ contact: marked, effects: effects }, { requestId });
}

export async function DELETE(_req: NextRequest, ctx: Context): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("manager", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  if (!z.uuid().safeParse(id).success) {
    return fail("validation_failed", t("Invalid contact."), 422, { requestId });
  }

  const admin = createAdminClient();
  const { data: contact, error: readError } = await admin
    .from("contacts")
    .select("id, display_name, is_personal")
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (readError) {
    return fail("internal_error", t("Could not unmark the contact as personal."), 500, {
      requestId,
    });
  }
  if (!contact) return fail("not_found", t("Contact not found."), 404, { requestId });

  // Idempotent audit: an already non-personal contact generates no new audit entry.
  if ((contact as { is_personal?: boolean }).is_personal !== true) {
    return ok({ contact: contact }, { requestId });
  }

  const { data: unmarked, error: updateError } = await admin
    .from("contacts")
    .update({ is_personal: false })
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .select("id, display_name, is_personal")
    .maybeSingle();
  if (updateError || !unmarked) {
    return fail("internal_error", t("Could not unmark the contact as personal."), 500, {
      requestId,
    });
  }

  // NOTHING else (D8): unmarking does NOT reactivate follow-ups, campaigns, or
  // prospecting. Anything canceled stays canceled, and records become VISIBLE again through …
  await audit({
    action: "contact.unmarked_personal",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "contact",
    resourceId: id,
    requestId,
    metadata: { contact_id: id, origem: "tela_do_contato" },
  });

  const leadId = await findOpenContactDeal(admin, authz.org.orgId, id);
  if (leadId) {
    await recordTimelineEntry(admin, {
      orgId: authz.org.orgId,
      contactId: id,
      leadId,
      tipo: "contact_unmarked_personal",
      motivo: "Personal mark removed by the team",
      atorUserId: authz.user.id,
      requestId,
      origem: "contacts/[id]/personal.DELETE",
    });
  }

  return ok({ contact: unmarked }, { requestId });
}
