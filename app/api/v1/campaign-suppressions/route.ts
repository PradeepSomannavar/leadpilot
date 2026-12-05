/**
 * GET  /api/v1/campaign-suppressions — who is excluded from all campaigns.
 * POST /api/v1/campaign-suppressions — adds a number to the list.
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { validAddress, addressSuffix, addressHash } from "@/lib/campanhas/exclusoes";
import { createExclusionSchema } from "@/lib/campanhas/schemas";
import { translate } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const COLUMNS = "id, contact_id, address_tail, reason, source, created_at, created_by";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaign_suppressions" });
  if (!authz.ok) return authz.response;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("campaign_suppressions")
    .select(COLUMNS)
    .eq("organization_id", authz.org.orgId)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  return ok(data ?? [], { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaign_suppressions" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const parsed = createExclusionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Enter a phone number."), 422, { requestId });
  }
  const { address, reason, contact_id } = parsed.data;

  if (!validAddress(address)) {
    return fail(
      "validation_failed",
      t("Phone number not in a sendable format — use the number with the country and area code."),
      422,
      { requestId },
    );
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("campaign_suppressions")
    .insert({
      organization_id: authz.org.orgId,
      contact_id: contact_id ?? null,
      recipient_address_hash: addressHash(address),
      address_tail: addressSuffix(address),
      reason: reason ?? null,
      source: "manual",
      created_by: authz.user.id,
    })
    .select(COLUMNS)
    .single();
  if (error) {
    // Already being on the list is the outcome the person wanted: returning 409 here
    // would make an idempotent action look like an error.
    if (error.code === "23505") {
      return ok({ ja_estava: true }, { requestId });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  void audit({
    action: "campaign.suppression_added",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "campaign_suppression",
    resourceId: (data as unknown as { id: string }).id,
    requestId,
    // No phone number in the audit: the last digits are enough to identify the row.
    metadata: { final: addressSuffix(address) },
  });

  return ok(data, { requestId, status: 201 });
}
