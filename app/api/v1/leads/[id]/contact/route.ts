import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { organizationProfile } from "@/lib/legal/country-profile";
import { contactCreateSchemaForCountry, validateRequest, type ContactCreate } from "@/lib/schemas";
import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { createContactHandler } from "@/app/api/v1/contacts/_handler";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success)
    return fail("validation_failed", "Invalid deal.", 422, { requestId });
  const supabase = await createClient();
    // spec 13 §4: writing is agent+ (viewer is read-only).
  const authz = await requireRole("agent", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const user = authz.user;
  const activeOrg = authz.org;
    // The data subject's document is validated using the organization's COUNTRY rule (issue
  // #1033):
  const perfil = await organizationProfile(supabase, activeOrg.orgId);

  let input;
  try {
    input = await validateRequest(contactCreateSchemaForCountry(perfil), req);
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
    const result = await createContactHandler(
      supabase,
      {
        organization_id: activeOrg.orgId,
                // The ROLE comes from the SESSION (never the body), as in the contacts route:
        actor: { type: "user", id: user.id, role: activeOrg.role },
        requestId,
        idioma: user.idioma,
      },
      input as ContactCreate,
      id,
    );
    return ok(result, { status: 201, requestId });
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }
}
