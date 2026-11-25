import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/lgpd/anonymize */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { ApiError } from "@/lib/api/types";
import {
  completarRedacaoDoContato,
  houveRedacao,
  type ClienteDaCascata,
} from "@/lib/lgpd/cascata";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { lgpdAnonymizeSchema, validateRequest } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  const supabase = await createClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return fail("unauthenticated", "Auth required.", 401, { requestId });
  }
  let input;
  try {
    input = await validateRequest(lgpdAnonymizeSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }

  // Fetch contact (RLS scoped).
  const { data: existing, error: selErr } = await supabase
    .from("contacts")
    .select("id, organization_id, is_anonymized, anonymized_at")
    .eq("id", input.contact_id)
    .maybeSingle();
  if (selErr) {
    return fail("internal_error", selErr.message, 500, { requestId });
  }
  if (!existing) {
    // Deliberately omits `t()`: the only consumer (`useAnonymizeContact`) uses
    // `showApiError`, which already translates `err.message` on the FRONTEND — translating here …
    return fail("not_found", "Contact not found.", 404, { requestId });
  }

  // Permission: admin IN THE CONTACT'S ORG (which may differ from the active org in the cookie)
  // OR platform_admin. The contact's org comes from a trusted RLS-scoped query.
  const authz = await requireRole("admin", {
    requestId,
    resource: "contact",
    allowPlatformAdmin: true,
    organizationId: existing.organization_id,
    permiteOrgSuspensa: true,
  });
  if (!authz.ok) return authz.response;

  // An early return here used to send 200 `already_anonymized` BEFORE
  // steps 2 and 3.
  const { data: stepData, error: c1Err } = await supabase.rpc("fn_lgpd_anonymize_contact", {
    p_organization_id: existing.organization_id,
    p_contact_id: existing.id,
  });
  if (c1Err) {
    if (c1Err.code === "42501") return fail("forbidden", "No permission to anonymize this contact.", 403, { requestId });
    if (c1Err.code === "P0002") return fail("not_found", "Contact not found.", 404, { requestId });
    if (c1Err.code === "40001") return fail("state_conflict", "The contact is being updated. Try again.", 409, { requestId });
    return fail("internal_error", `contacts: ${c1Err.message}`, 500, { requestId });
  }
  const step = z.object({ already_anonymized: z.boolean(), anonymized_at: z.string().nullable() }).safeParse(stepData);
  if (!step.success) return fail("internal_error", "Couldn't confirm the anonymization.", 500, { requestId });
  const isResuming = step.data.already_anonymized;

  // These steps used to be inline, and the title redaction rule ended up in
  // two places when the sweep was added to the cron.
  const redaction = await completarRedacaoDoContato(supabase as unknown as ClienteDaCascata, {
    id: existing.id,
    organizationId: existing.organization_id,
  });
  for (const failureResponse of redaction.falhas) {
    console.error("[lgpd.anonymize]", failureResponse);
  }

  // Emit + audit.
  await supabase
    .rpc("emit_event", {
      p_event_type: "contact.anonymized",
      p_entity_kind: "contact",
      p_entity_id: existing.id,
      p_payload: {
        contact_id: existing.id,
        actor_user_id: user.id,
        justification: input.justification,
      },
      p_metadata: { request_id: requestId },
      p_organization_id: existing.organization_id,
    })
    .then(({ error }) => {
      if (error) console.error("[lgpd.anonymize] emit_event failed", error.message);
    });

  await audit({
    // Auditing resumed work as the original execution would misstate when
    // the right was exercised — the audit record is what answers the data subject.
    action: isResuming ? "lgpd.anonymize_catchup" : "lgpd.anonymize_executed",
    actorUserId: user.id,
    organizationId: existing.organization_id,
    resourceType: "contact",
    resourceId: existing.id,
    requestId,
    metadata: {
      contact_id: existing.id,
      justification: input.justification,
      // What actually changed. This was the literal ["contacts","crm_leads",
      // "crm_lead_activities"] — on resumption `contacts` is unchanged, and the …
      redacted_tables: [...(isResuming ? [] : ["contacts"]), ...redaction.tabelas],
      redacted_lead_ids: redaction.leadsRedigidas,
      redacted_activities: redaction.atividadesRedigidas,
      ...(redaction.falhas.length > 0 ? { failures: redaction.falhas } : {}),
      storage_media_deletion: "deferred_epic_08",
    },
  });

  // `action` in all THREE outcomes; the middle one is new.
  const outcome = !isResuming ? "anonymized" : houveRedacao(redaction) ? "resumed" : "already_anonymized";

  return ok(
    {
      contact_id: existing.id,
      anonymized_at: step.data.anonymized_at,
      action: outcome,
      redacted_lead_ids: redaction.leadsRedigidas,
      redacted_activities: redaction.atividadesRedigidas,
    },
    { requestId },
  );
}
