/** GET /api/v1/lgpd/requests/[id]/preview */
import { randomUUID } from "node:crypto";
import { installationValue } from "@/lib/installation/config";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { collectExportData } from "@/lib/lgpd/export-collector";
import { maskEmail, maskPhone } from "@/lib/lgpd/mask";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const SAMPLE_LIMIT = 10;

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("admin", {
    requestId,
    resource: "lgpd_requests",
    allowPlatformAdmin: "leitura",
    permiteOrgSuspensa: true,
  });
  if (!authz.ok) return authz.response;
  const t = (message: string) => translate(message, authz.user.idioma);
  const { org: activeOrg } = authz;

  const { id } = await params;
  const orgId = activeOrg.orgId;
  const admin = createAdminClient();

  // Fetch lgpd_request to get contact_id and external_customer_id
  const { data: request, error: reqErr } = await admin
    .from("lgpd_requests")
    .select("id, contact_id, external_customer_id, request_type")
    .eq("organization_id", orgId)
    .eq("id", id)
    .maybeSingle();

  if (reqErr) {
    return fail("internal_error", reqErr.message, 500, { requestId });
  }
  if (!request) {
    return fail("not_found", t("Request not found."), 404, { requestId });
  }

  // collectExportData — read-only, never writes
  const payload = await collectExportData({
      // Resolve the data protection officer fallback HERE and inject it: the LGPD
      // collector does not look up settings, so collection without an identifier still …
      dpoDaInstalacao: (await installationValue("LGPD_DPO_EMAIL")).valor?.trim() || null,
    organizationId: orgId,
    requestId: id,
    contactId: request.contact_id,
    externalCustomerId: request.external_customer_id,
  });

  // Build counts per category
  const counts = {
    conversations: payload.conversations.length,
    messages_total: payload.messages_count_total,
    leads: payload.leads.length,
    orders: payload.orders.length,
    activities: payload.activities.length,
    audit_entries: payload.audit_log_extract.length,
    consents: payload.consents.length,
  };

  // Build masked samples (10 rows per category, CPF never returned)
  const contact_masked = payload.contact
    ? {
        id: payload.contact.id,
        name: payload.contact.name,
        display_name: payload.contact.display_name,
        address_book_name: payload.contact.address_book_name,
        email: maskEmail(payload.contact.email),
        phone_number: maskPhone(payload.contact.phone_number),
        // cpf_present tells whether it exists — CPF value itself NEVER exposed
        cpf_present: payload.contact.cpf_present,
        birthdate: payload.contact.birthdate,
        is_blocked: payload.contact.is_blocked,
        is_anonymized: payload.contact.is_anonymized,
        tags: payload.contact.tags,
        source: payload.contact.source,
        created_at: payload.contact.created_at,
        last_activity_at: payload.contact.last_activity_at,
      }
    : null;

  const sample = {
    conversations: payload.conversations.slice(0, SAMPLE_LIMIT),
    messages_recent: payload.messages_recent.slice(0, SAMPLE_LIMIT).map((m) => ({
      ...m,
      // Mask message body if it contains likely PII patterns — keep structural info
      body: m.body ? "[masked]" : null,
      // Media transcripts and OCR are the same data subject content in another form:
      // mask them like `body`, or the spread above would return them raw.
      media_derived_text: m.media_derived_text ? "[masked]" : null,
    })),
    leads: payload.leads.slice(0, SAMPLE_LIMIT),
    orders: payload.orders.slice(0, SAMPLE_LIMIT),
    activities: payload.activities.slice(0, SAMPLE_LIMIT),
    audit_entries: payload.audit_log_extract.slice(0, SAMPLE_LIMIT),
    consents: payload.consents,
  };

  return ok(
    {
      request_id: id,
      request_type: request.request_type,
      no_local_footprint: payload.no_local_footprint,
      generated_at: payload.generated_at,
      contact: contact_masked,
      counts,
      sample,
    },
    { requestId },
  );
}
