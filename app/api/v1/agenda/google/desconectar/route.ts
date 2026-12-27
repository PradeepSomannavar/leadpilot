import { requireSupportWrite } from "@/lib/impersonate/support";
/** DISCONNECT THE GOOGLE CALENDAR. */
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { PROVEDOR_GOOGLE } from "@/lib/calendar/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { translate as translateText } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const requestBodySchema = z.object({
  /** Missing = the caller's own connection. Present = requires `manager`. */
  user_id: z.string().uuid().optional(),
});

export async function DELETE(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = req.headers.get("x-request-id") ?? undefined;

  const authorization = await requireRole("agent", { requestId, resource: "calendar_connections" });
  if (!authorization.ok) return authorization.response;
  const translate = (text: string) => translateText(text, authorization.user.idioma);
  const { user, org } = authorization;

  let targetUserId = user.id;
  const bruto = await req.json().catch(() => ({}));
  const parsedBody = requestBodySchema.safeParse(bruto);
  if (!parsedBody.success) {
    return fail("validation_failed", translate("Invalid body to disconnect."), 422, { requestId });
  }
  if (parsedBody.data.user_id && parsedBody.data.user_id !== user.id) {
    // Disconnecting someone ELSE's calendar is an administrative action, not routine use.
    const managerAuthorization = await requireRole("manager", { requestId, resource: "calendar_connections" });
    if (!managerAuthorization.ok) return managerAuthorization.response;
    targetUserId = parsedBody.data.user_id;
  }

  const admin = createAdminClient();

  // Explicit tenant filter on the service-role client — doctrine allows no
  // exceptions, even when `user_id` would already constrain the query.
  const { data: connections, error: readError } = await admin
    .from("calendar_connections")
    .select("id, account_email")
    .eq("organization_id", org.orgId)
    .eq("user_id", targetUserId)
    // Use the CONSTANT. It used to be `"google"`, causing disconnect to return
    // 404 "No Google Calendar is connected" for people who DID have one connected.
    .eq("provider", PROVEDOR_GOOGLE);

  if (readError) {
    return fail("internal_error", readError.message, 500, { requestId });
  }
  if (!connections || connections.length === 0) {
    // 404, not 200: claiming "disconnected" when nothing exists is the same
    // kind of lie as "Marked ✓" without a database row.
    return fail("not_found", translate("This person doesn't have a Google Calendar connected."), 404, {
      requestId,
    });
  }

  const connectionIds = connections.map((connection) => connection.id);

  const { error: externalEventsError } = await admin
    .from("calendar_external_events")
    .delete()
    .eq("organization_id", org.orgId)
    .in("connection_id", connectionIds);
  if (externalEventsError) return fail("internal_error", externalEventsError.message, 500, { requestId });

  const { error: calendarsError } = await admin
    .from("calendar_connection_calendars")
    .delete()
    .eq("organization_id", org.orgId)
    .in("connection_id", connectionIds);
  if (calendarsError) return fail("internal_error", calendarsError.message, 500, { requestId });

  const { error: connectionError } = await admin
    .from("calendar_connections")
    .update({
      status: "disconnected",
      oauth_access_token_encrypted: null,
      oauth_refresh_token_encrypted: null,
      token_expires_at: null,
      sync_token: null,
      last_sync_error: null,
    })
    .eq("organization_id", org.orgId)
    .in("id", connectionIds);
  if (connectionError) return fail("internal_error", connectionError.message, 500, { requestId });

  // ONE ROW PER CONNECTION, not one row using `ids[0]`.
  for (const connection of connections) {
    await audit({
      action: "agenda.google.conexao_desconectada",
      organizationId: org.orgId,
      resourceType: "calendar_connections",
      resourceId: connection.id,
      metadata: { user_id: targetUserId, por: user.id, conta: connection.account_email },
    });
  }

  return ok({ desconectadas: connectionIds.length }, { requestId });
}
