import { requireSupportWrite } from "@/lib/impersonate/support";
/** REACTIVATE AN APPOINTMENT TYPE — the other side of the sibling route's `DELETE`. */
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const requestBody = z.object({ id: z.string().uuid() });

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = req.headers.get("x-request-id") ?? undefined;
  const authorized = await requireRole("manager", { requestId, resource: "calendar_event_types" });
  if (!authorized.ok) return authorized.response;
  const t = (text: string) => translate(text, authorized.user.idioma);

  const readResult = requestBody.safeParse(await req.json().catch(() => ({})));
  if (!readResult.success) return fail("validation_failed", t("invalid body"), 422, { requestId });

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("calendar_event_types")
    .update({ is_active: true })
    .eq("id", readResult.data.id)
    // The tenant comes from the SESSION, never the body — the body contains
    // only the type `id`, and without this filter the service role could reactivate another tenant's type.
    .eq("organization_id", authorized.org.orgId)
    .select("id")
    .maybeSingle();

  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!data) return fail("not_found", t("Appointment type not found."), 404, { requestId });

  await audit({
    actorUserId: authorized.user.id,
    action: "calendar.appointment_type_reactivated",
    organizationId: authorized.org.orgId,
    resourceType: "calendar_event_types",
    resourceId: readResult.data.id,
    metadata: {},
  });
  return ok(data, { requestId });
}
