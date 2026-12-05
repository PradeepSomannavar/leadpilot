import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/leads/[id]/next-action */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/auth/require-role";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

const Body = z.object({
  decision: z.enum(["approve", "dismiss"]),
    /** WHICH proposal was on screen — its identity, not its text. */
  approved_seq: z.number().int().nonnegative(),
});

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id: leadId } = await ctx.params;

    // Same baseline as move: whoever can't change the deal can't decide for it.
    // `viewer` reads the board and sees the proposal, but can't accept or dismiss it.
  const authz = await requireRole("agent", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user } = authz;

  const supabase = await createClient();

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid body."), 422, {
      requestId,
      details: { issues: parsed.error.issues },
    });
  }
  const { decision, approved_seq } = parsed.data;

    // The lead comes through the caller's RLS — it proves the organization, never the body.
  const { data: lead, error: leadErr } = await supabase
    .from("crm_leads")
    .select("id, organization_id, contact_id, status")
    .eq("id", leadId)
    .maybeSingle();
  if (leadErr) return fail("internal_error", leadErr.message, 500, { requestId });
  if (!lead) return fail("not_found", t("Lead not found."), 404, { requestId });

  const row = lead as {
    id: string;
    organization_id: string;
    contact_id: string | null;
    status: string;
  };
  if (!row.contact_id) {
    return fail(
      "next_action_absent",
      t("This deal has no contact, so there's no proposal from the agent."),
      409,
      { requestId },
    );
  }

  const { data: state, error: stateError } = await supabase
    .from("lead_state")
    .select("next_action, next_action_seq")
    .eq("organization_id", row.organization_id)
    .eq("contact_id", row.contact_id)
    .maybeSingle();
  if (stateError) return fail("internal_error", stateError.message, 500, { requestId });

  const stateRow = state as { next_action: string | null; next_action_seq: number } | null;
  const current = stateRow?.next_action?.trim() ?? null;
  if (!current) {
    return fail("next_action_absent", t("There's no pending proposal for this deal."), 409, {
      requestId,
    });
  }

  if (stateRow!.next_action_seq !== approved_seq) {
        // Stale authorization: the click authorized a DIFFERENT proposal. Comparing
        // identity, not text, catches a rewrite with the same words.
    return fail(
      "next_action_changed",
      t("The proposal changed since you read it. Check the new one before deciding."),
      409,
      { requestId, details: { current_text: current, current_seq: stateRow!.next_action_seq } },
    );
  }

  const activity = await emitLeadActivity(supabase, {
    organizationId: row.organization_id,
    leadId: row.id,
    contactId: row.contact_id,
    type: decision === "approve" ? "next_action_approved" : "next_action_dismissed",
    sourceModule: "crm",
    sourceId: row.id,
    actor: { type: "user", id: user.id },
    reason: decision === "approve" ? `Aprovou: ${current}` : `Descartou: ${current}`,
    payload: { next_action: current, decision },
  });
  if (!activity.ok) {
    return fail("internal_error", activity.error ?? "activity insert failed", 500, {
      requestId,
    });
  }

  // Decided is decided: the proposal leaves the scene in both cases, otherwise the card
  // would keep asking for the same decision the person just made.
  const { error: clearError } = await supabase
    .from("lead_state")
    .update({ next_action: null })
    .eq("organization_id", row.organization_id)
    .eq("contact_id", row.contact_id);
  if (clearError) return fail("internal_error", clearError.message, 500, { requestId });

  return ok({ lead_id: row.id, decision, next_action: current }, { requestId });
}
