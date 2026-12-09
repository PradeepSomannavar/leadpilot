/**
 * POST /api/v1/contacts/:id/roteiros/:enrollmentId/negocio (manager+) —
 * SELECT the deal for this script run (#3363).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Same link type and key as in `lib/followup/negocio-do-roteiro.ts`. */
const LINK_EVENT_TYPE = "roteiro_negocio";
const LINK_KEY = "roteiro_negocio";

type RouteCtx = { params: Promise<{ id: string; enrollmentId: string }> };

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  // Read-only administrative support cannot select the deal: the write guard
  // comes first, as in the other mutating routes.
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id, enrollmentId } = await ctx.params;
  if (!UUID_RX.test(id) || !UUID_RX.test(enrollmentId)) {
    return fail("invalid_request", "invalid id.", 400, { requestId });
  }

  const authz = await requireRole("manager", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  if (!(await isModuleEnabled(createAdminClient(), "fluxos_atendimento"))) {
    return fail("not_found", t("Resource not found."), 404, { requestId });
  }

  let body: { lead_id?: unknown };
  try {
    body = (await req.json()) as { lead_id?: unknown };
  } catch {
    return fail("invalid_request", "Invalid JSON.", 400, { requestId });
  }
  const leadId = body.lead_id;
  if (typeof leadId !== "string" || !UUID_RX.test(leadId)) {
    return fail("invalid_request", t("Choose the deal."), 400, { requestId });
  }

  const supabase = await createClient();

  // 1. The run must be active and belong to THIS contact and organization.
  const { data: enrollment, error: enrollmentErr } = await supabase
    .from("followup_enrollments")
    .select("id, status, contact_id")
    .eq("id", enrollmentId)
    .eq("organization_id", authz.org.orgId)
    .eq("contact_id", id)
    .maybeSingle();
  if (enrollmentErr) return fail("internal_error", enrollmentErr.message, 500, { requestId });
  if (!enrollment) return fail("not_found", t("Script not found."), 404, { requestId });
  if (enrollment.status !== "coletando") {
    // A finished run selects nothing: the next one resolves the deal again.
    return fail("not_live", t("This script has already finished."), 409, { requestId });
  }

  // 2. The selected card must be an OPEN deal for the same contact.
  const { data: lead, error: leadErr } = await supabase
    .from("crm_leads")
    .select("id, status, contact_id")
    .eq("id", leadId)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (leadErr) return fail("internal_error", leadErr.message, 500, { requestId });
  if (!lead || lead.contact_id !== id || lead.status !== "open") {
    return fail("invalid_lead", t("Invalid deal for this contact."), 422, { requestId });
  }

  // 3. FIRST WINS: if a link already exists, the route returns it instead of
  // switching the target halfway through the run.
  const { data: existing, error: linkError } = await supabase
    .from("followup_enrollment_events")
    .select("payload")
    .eq("organization_id", authz.org.orgId)
    .eq("enrollment_id", enrollmentId)
    .eq("event_type", LINK_EVENT_TYPE)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (linkError) return fail("internal_error", linkError.message, 500, { requestId });
  const linkedLeadId = (existing?.payload as { lead_id?: unknown } | null | undefined)?.lead_id;
  if (typeof linkedLeadId === "string" && linkedLeadId !== "") {
    return ok({ lead_id: linkedLeadId }, { requestId });
  }

  const { error: insertErr } = await supabase.from("followup_enrollment_events").insert({
    organization_id: authz.org.orgId,
    enrollment_id: enrollmentId,
    node_id: null,
    event_type: LINK_EVENT_TYPE,
    payload: { lead_id: leadId },
    idempotency_key: LINK_KEY,
  });
  if (insertErr) {
    // If someone else clicks at the same time, the unique idempotency index
    // rejects the second insert and keeps the first link.
    if (insertErr.code !== "23505") {
      return fail("internal_error", insertErr.message, 500, { requestId });
    }
    const { data: saved } = await supabase
      .from("followup_enrollment_events")
      .select("payload")
      .eq("organization_id", authz.org.orgId)
      .eq("enrollment_id", enrollmentId)
      .eq("event_type", LINK_EVENT_TYPE)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    const savedLeadId = (saved?.payload as { lead_id?: unknown } | null | undefined)?.lead_id;
    return ok({ lead_id: typeof savedLeadId === "string" ? savedLeadId : leadId }, { requestId });
  }

  // A PERSON makes this selection: the script trail has no author column,
  // so the audit log records who chose it — the same place …
  void audit({
    action: "followup_enrollment.negocio_escolhido",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "followup_enrollment",
    resourceId: enrollmentId,
    requestId,
    metadata: { lead_id: leadId, contact_id: id },
  });

  return ok({ lead_id: leadId }, { requestId });
}
