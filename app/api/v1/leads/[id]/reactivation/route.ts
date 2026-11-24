import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/leads/[id]/reactivation */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { registraFalhaDeAtividade } from "@/lib/leads/activity-write-failure";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

const Body = z.object({
  decision: z.enum(["accept", "dismiss"]),
  /** WHICH proposal was on screen. See the `?` in the header. */
  proposal_id: z.string().uuid(),
});

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id: leadId } = await ctx.params;

  const guard = await requireRole("agent", { requestId });
  if (!guard.ok) return guard.response;
  const t = (texto: string) => traduzir(texto, guard.user.idioma);
  const orgId = guard.org.orgId;
  const userId = guard.user.id;

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_body", t("decision and proposal_id are required."), 400, { requestId });
  }
  const { decision, proposal_id } = parsed.data;

  const supabase = await createClient();

  // The conditional UPDATE is the lock: `status = 'pending'` in the WHERE. Read-then-
  // write would leave a window for the watcher to win the proposal in between.
  const { data: decidida, error } = await supabase
    .from("crm_lead_reactivations")
    .update({
      status: decision === "accept" ? "accepted" : "dismissed",
      decided_at: new Date().toISOString(),
      decided_by_user_id: userId,
    })
    .eq("id", proposal_id)
    .eq("lead_id", leadId)
    .eq("organization_id", orgId)
    .eq("status", "pending")
    .select("id, expires_at")
    .maybeSingle();

  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!decidida) {
    // We don't distinguish "doesn't exist" from "is no longer pending" in the MESSAGE
    // to avoid leakage? No:
    const { data: existe } = await supabase
      .from("crm_lead_reactivations")
      .select("status")
      .eq("id", proposal_id)
      .eq("lead_id", leadId)
      .maybeSingle();
    if (existe) {
      return fail(
        "reactivation_not_pending",
        `${t("This suggestion has already been")} ${
          (existe as { status: string }).status === "expired" ? t("closed due to deadline") : t("decided")
        }.`,
        409,
        { requestId },
      );
    }
    return fail("not_found", t("Suggestion not found."), 404, { requestId });
  }

  const { data: lead } = await supabase
    .from("crm_leads")
    .select("contact_id")
    .eq("id", leadId)
    .maybeSingle();
  const contactId = (lead as { contact_id: string | null } | null)?.contact_id ?? null;

  // `cron_jobs` + `followup_turn` is how every scheduled message leaves this
  // product.
  let envioAgendado = false;
  if (decision === "accept" && contactId) {
    const { data: pendente } = await supabase
      .from("cron_jobs")
      .select("id")
      .eq("organization_id", orgId)
      .eq("contact_id", contactId)
      .eq("kind", "at")
      .eq("job_kind", "followup_turn")
      .eq("enabled", true)
      .gt("next_run_at", new Date().toISOString())
      .maybeSingle();
    if (!pendente) {
      const { error: cronErr } = await supabase.from("cron_jobs").insert({
        organization_id: orgId,
        contact_id: contactId,
        kind: "at",
        job_kind: "followup_turn",
        // Now: the person just authorized it. Delaying would turn a
        // decision into a promise, which is exactly what this whole wave fights.
        next_run_at: new Date().toISOString(),
        payload: {
          reason: "Re-engagement authorized by a human",
          promise: null,
          promised_at: null,
          source: "reactivation",
          proposal_id,
        },
      });
      envioAgendado = !cronErr;
    }
  }

  const atividade = await emitLeadActivity(supabase, {
    organizationId: orgId,
    leadId,
    contactId,
    type: decision === "accept" ? "reactivation_accepted" : "reactivation_dismissed",
    sourceModule: "crm",
    sourceId: leadId,
    actor: { type: "user", id: userId },
    // Names the decision, never the proposal content or deal data.
    // Canonical in Portuguese: the READ translates it (`t(item.reason)`).
    reason:
      decision === "accept"
        ? "Re-engagement approved"
        : "Contact follow-up discarded — decision recorded",
    payload: { proposal_id },
  });
  if (!atividade.ok) {
    // HIGH: this activity IS THE DECISION RECORD, not a trail of something already
    // visible.
    await registraFalhaDeAtividade(supabase, {
      organizationId: orgId,
      leadId,
      tipo: decision === "accept" ? "reactivation_accepted" : "reactivation_dismissed",
      origem: "api/v1/leads/[id]/reactivation",
      erro: atividade.error,
      requestId,
    });
    return fail(
      "activity_write_failed",
      t("The decision couldn't be recorded. Nothing was sent to the client."),
      500,
      { requestId },
    );
  }

  return ok(
    {
      id: (decidida as { id: string }).id,
      status: decision === "accept" ? "accepted" : "dismissed",
      // The field CAME BACK, and now tells the truth: it reflects whether a
      // `followup_turn` was actually enqueued.
      envio_agendado: envioAgendado,
    },
    { requestId },
  );
}
