import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/contacts/[id]/proposals/[proposal_id] */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { patchContactHandler } from "@/app/api/v1/contacts/_handler";
import { ApiError } from "@/lib/api/types";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string; proposal_id: string }>;
}

const Body = z.object({
  decision: z.enum(["accept", "dismiss"]),
  /** Why it was dismissed. This closes the feedback loop — without it, the signal is just a number. */
  motivo: z.string().max(300).optional(),
});

interface DecidedProposal {
  id: string;
  field: string;
  proposed_value: string;
  previous_value: string | null;
}

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id: contactId, proposal_id } = await ctx.params;

  // `agent`: parity with the contact's own PATCH. Confirming data means
  // editing the record, which is the responsibility of the person serving the customer.
  const guard = await requireRole("agent", { requestId });
  if (!guard.ok) return guard.response;
  const t = (text: string) => translate(text, guard.user.idioma);
  const orgId = guard.org.orgId;
  const userId = guard.user.id;

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_body", t("decision is required (accept | dismiss)."), 400, { requestId });
  }
  const { decision, motivo } = parsed.data;

  const supabase = await createClient();

  const { data: decidedProposal, error } = await supabase
    .from("contact_field_proposals")
    .update({
      status: decision === "accept" ? "accepted" : "dismissed",
      decided_at: new Date().toISOString(),
      decided_by_user_id: userId,
      rejection_reason: decision === "dismiss" ? (motivo ?? null) : null,
    })
    .eq("id", proposal_id)
    .eq("contact_id", contactId)
    .eq("organization_id", orgId)
    .eq("status", "pending")
    .select("id, field, proposed_value, previous_value")
    .maybeSingle();

  if (error) return fail("internal_error", error.message, 500, { requestId });

  if (!decidedProposal) {
    // Distinguishing "already decided" from "does not exist" HELPS and reveals nothing: otherwise,
    // the person may click again thinking the first attempt failed.
    const { data: existingProposal } = await supabase
      .from("contact_field_proposals")
      .select("status")
      .eq("id", proposal_id)
      .eq("contact_id", contactId)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (existingProposal) {
      const status = (existingProposal as { status: string }).status;
      return fail(
        "proposal_not_pending",
        status === "expired" ? t("This suggestion expired due to its deadline.") : t("This suggestion has already been decided."),
        409,
        { requestId },
      );
    }
    return fail("not_found", t("Suggestion not found."), 404, { requestId });
  }

  const proposal = decidedProposal as DecidedProposal;

  if (decision === "dismiss") {
    await audit({
      action: "contact.field_rejected",
      actorUserId: userId,
      organizationId: orgId,
      resourceType: "contact",
      resourceId: contactId,
      requestId,
      metadata: {
        proposal_id: proposal.id,
        campo: proposal.field,
        // The rejected value is included in the audit so the AI's error pattern can be
        // understood later — and it was already in the database anyway …
        valor_recusado: proposal.proposed_value,
        motivo: motivo ?? null,
      },
    });
    return ok({ decision: "dismissed", campo: proposal.field }, { requestId });
  }

  // ---- accept: now it writes, through the path that already enforces the rules ----
  try {
    await patchContactHandler(
      supabase,
      { organization_id: orgId, actor: { type: "user", id: userId }, requestId },
      contactId,
      {
        [proposal.field]: proposal.proposed_value,
        // The LEGAL BASIS, recorded in the same operation (spec 17 §4b).
        consent: {
          transactional: {
            granted: true,
            granted_at: new Date().toISOString(),
            source: `provided by the data subject in a conversation; confirmed by user ${userId}`,
          },
        },
      } as never,
    );
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      // A 403 for an anonymized contact arrives here. The proposal was already marked
      // `accepted` by the UPDATE above — intentionally so:
      return fail(err.code, err.message ?? t("Couldn't save."), err.status, { requestId });
    }
    return fail("internal_error", t("It wasn't possible to save the data."), 500, { requestId });
  }

  await audit({
    action: "contact.field_confirmed",
    actorUserId: userId,
    organizationId: orgId,
    resourceType: "contact",
    resourceId: contactId,
    requestId,
    metadata: {
      proposal_id: proposal.id,
      campo: proposal.field,
      // The pair required by L-06 comes from the PROPOSAL: `previous_value` was
      // captured when it was created, so it exists even if the field has …
      old_value: proposal.previous_value,
      new_value: proposal.proposed_value,
      legal_basis: "L-05 transactional (data provided by the data subject in a conversation they started)",
    },
  });

  return ok({ decision: "accepted", campo: proposal.field }, { requestId });
}
