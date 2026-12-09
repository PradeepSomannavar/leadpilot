import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { resolveAuthDual, tokenWriteLimit } from "@/lib/api/auth-dual";
import { createAdminClient } from "@/lib/supabase/admin";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { updateServiceSources } from "@/lib/calendar/services/consulta";
import { serviceRpc } from "@/lib/calendar/services/escrita";
import { ApiError } from "@/lib/api/types";
import { translate } from "@/lib/i18n/dicionario";

/** Refresh is an explicit action. Viewers can still read without side effects. */
export async function POST(req: NextRequest) {
  const denied = await requireSupportWrite(); if (denied) return denied;
  const requestId = randomUUID();
  const auth = await resolveAuthDual(req, { requestId, resource: "agenda", role: "agent", scope: "mcp:write" });
  if (!auth.ok) return auth.response;
  const ceiling = await tokenWriteLimit(auth, "agenda", requestId); if (ceiling) return ceiling;
  const t = (s: string) => translate(s, auth.idioma ?? "en");
  const body = z.object({ event_type_id: z.uuid() }).strict().safeParse(await req.json().catch(() => null));
  if (!body.success) return fail("validation_failed", t("Invalid query."), 422, { requestId });
  const db = createAdminClient(); const ctx = { organization_id: auth.organizationId, actor: auth.actor, requestId };
  try {
    // Revalidate the current actor before any network call. Do not accept actor/org from the body.
    await serviceRpc(db, ctx, "fn_calendar_service_assert_actor", { p_role: "agent" });
    const result = await updateServiceSources(db, ctx.organization_id, body.data.event_type_id);
    await audit({ action: "agenda.service_refresh", actorUserId: auth.actor.type === "user" ? auth.actor.id : null,
      actorApiTokenId: auth.apiTokenId ?? null, organizationId: ctx.organization_id, requestId, metadata: { complete: result.complete } });
    return ok(result, { requestId });
  } catch (e) {
    if (e instanceof ApiError) return fail(e.code, t(e.message), e.status, { requestId });
    return fail("internal_error", t("We couldn't refresh the sources. The time slot still has no availability confirmation."), 500, { requestId });
  }
}
