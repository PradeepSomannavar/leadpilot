import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET    /api/v1/contacts/[id] — fetch one (handler in ../_handler.ts)
 * PATCH  /api/v1/contacts/[id] — update (handler in ../_handler.ts) …
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import { ok, fail, noContent } from "@/lib/api/wrappers";
import { apiActiveOrganization, requireRole } from "@/lib/auth/require-role";
import { loadAuthUser } from "@/lib/auth/server";
import { translate } from "@/lib/i18n/dicionario";
import { contactPatchSchemaForCountry, validateRequest } from "@/lib/schemas";
import { organizationProfile } from "@/lib/legal/country-profile";
import { createClient } from "@/lib/supabase/server";

import { apiPhoneSource, apiPhoneType, apiPhoneWhatsapp } from "./phones/_handler";

import { deleteContactHandler, getContactHandler, patchContactHandler } from "../_handler";

export const dynamic = "force-dynamic";

/**
 * The record's additional phone numbers (Spec 31, B1), plus the type and WhatsApp
 * value of the primary number, which the record handler does not select.
 */
async function contactPhones(
  supabase: SupabaseClient,
  organizationId: string,
  contactId: string,
  requestId: string,
): Promise<{
  phone_type: string | null;
  phone_whatsapp: string | null;
  phone_label: string | null;
  additional_phones: Array<{
    id: string;
    phone_number: string;
    type: string;
    whatsapp: string;
    label: string | null;
    origin: string;
    created_at: string;
  }>;
}> {
  const { data: primaryPhone, error: primaryError } = await supabase
    .from("contacts")
    .select("phone_type, phone_whatsapp, phone_label")
    .eq("organization_id", organizationId)
    .eq("id", contactId)
    .maybeSingle();
  const { data: extras, error: extraPhonesError } = await supabase
    .from("contact_phones")
    .select("id, phone_number, type, whatsapp, label, source, created_at")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .order("created_at", { ascending: true });
  const queryError = primaryError ?? extraPhonesError;
  if (queryError) throw new ApiError(500, "internal_error", undefined, requestId, queryError.message);
  return {
    phone_type: primaryPhone?.phone_type
      ? apiPhoneType(primaryPhone.phone_type)
      : null,
    phone_whatsapp: primaryPhone?.phone_whatsapp
      ? apiPhoneWhatsapp(primaryPhone.phone_whatsapp)
      : null,
    phone_label: primaryPhone?.phone_label ?? null,
    additional_phones: (extras ?? []).map((e) => ({
      // The ID is used by the edit, remove, and make-primary routes.
      id: e.id,
      phone_number: e.phone_number,
      type: apiPhoneType(e.type),
      whatsapp: apiPhoneWhatsapp(e.whatsapp),
      label: e.label,
      origin: apiPhoneSource(e.source),
      created_at: e.created_at,
    })),
  };
}

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;

  const supabase = await createClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return fail("unauthenticated", "Auth required.", 401, { requestId });
  }

  const authUser = await loadAuthUser();
  const t = (text: string) => translate(text, authUser?.idioma ?? "en");
  const activeOrganizationResult = await apiActiveOrganization(authUser, requestId);
  if (!activeOrganizationResult.ok) return activeOrganizationResult.response;
  const activeOrg = activeOrganizationResult.org;
  if (!activeOrg) {
    return fail("no_active_org", t("No active organization."), 403, { requestId });
  }

  const decryptPurpose = req.headers.get("x-decrypt-purpose");

  try {
    const result = await getContactHandler(
      supabase,
      {
        organization_id: activeOrg.orgId,
        actor: { type: "user", id: user.id },
        requestId,
        idioma: authUser?.idioma,
      },
      { contactId: id, decryptPurpose },
    );
    const phoneDetails = await contactPhones(supabase, activeOrg.orgId, id, requestId);
    return ok({ ...result, ...phoneDetails }, { requestId });
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, { requestId });
    }
    throw err;
  }
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const supabase = await createClient();
  // spec 13 §4: writing requires agent+ (viewer is read-only).
  const authz = await requireRole("agent", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const user = authz.user;
  const activeOrg = authz.org;

  // The data subject's document is validated using the organization's COUNTRY rules (issue
  // #1033) — as with POST, the organization decides, not the request body.
  const profile = await organizationProfile(supabase, activeOrg.orgId);

  let input;
  try {
    input = await validateRequest(contactPatchSchemaForCountry(profile), req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }

  try {
    const contact = await patchContactHandler(
      supabase,
      {
        organization_id: activeOrg.orgId,
        actor: { type: "user", id: user.id },
        requestId,
        idioma: user.idioma,
      },
      id,
      input,
    );
    return ok(contact, { requestId });
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, { requestId });
    }
    throw err;
  }
}

export async function DELETE(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("agent", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const user = authz.user;
  const activeOrg = authz.org;

  const supabase = await createClient();

  try {
    await deleteContactHandler(
      supabase,
      {
        organization_id: activeOrg.orgId,
        actor: { type: "user", id: user.id },
        requestId,
        idioma: user.idioma,
      },
      id,
    );
    return noContent(requestId);
  } catch (err) {
    if (err instanceof ApiError) {
      // `details` carries the links that prevented deletion (#1925); without it, the
      // UI only has the generic message.
      return fail(err.code, err.message, err.status, { details: err.details, requestId });
    }
    throw err;
  }
}
