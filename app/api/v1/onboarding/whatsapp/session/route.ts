import { randomUUID } from "node:crypto";
import { ok, fail } from "@/lib/api/wrappers";
import { loadAuthUser, isMfaOutstanding } from "@/lib/auth/server";
import { apiActiveOrganization, requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getWahaClient } from "@/lib/waha/client";
import { connectWahaChannel, ChannelConnectionError } from "@/lib/channels/connect-waha";
import { loadOnboardingChannel } from "@/lib/channels/onboarding-session";
import { traduzirLimiteDoPlano } from "@/lib/cobranca/limites";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const user = await loadAuthUser(); if (!user) return fail("unauthenticated", "Session expired", 401, { requestId });
  const activeContext = await apiActiveOrganization(user, requestId);
  if (!activeContext.ok) return activeContext.response;
  const org = activeContext.org; if (!org) return fail("tenant_not_found", "No active organization", 404, { requestId });
  if (await isMfaOutstanding()) return fail("mfa_required", "Confirm two-step verification.", 403, { requestId });
  const waha = getWahaClient(); if (!waha) return ok({ status: "WAHA_NOT_CONFIGURED", session: null }, { requestId });
  try {
    const db = await createClient(); const channel = await loadOnboardingChannel(db, org.orgId);
    if (!channel || channel.archived_at) return ok({ status: "NOT_STARTED", session: null }, { requestId });
    const remote = await waha.getVerifiedSession(channel.waha_session_name);
    const status = remote?.status ?? "STOPPED";
    const { error, data } = await db.from("channel_sessions").update({ status, last_health_check_at: new Date().toISOString() })
      .eq("organization_id", org.orgId).eq("id", channel.id).is("archived_at", null).select("id").maybeSingle();
    if (error || !data) throw new Error("connection_sync_failed");
    return ok({ status, session: channel.waha_session_name, channel_session_id: channel.id }, { requestId });
  } catch { return fail("connection_status_failed", "Couldn't check the connection. Try again.", 502, { requestId }); }
}

export async function POST(req: Request): Promise<Response> {
  const denied = await requireSupportWrite(); if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "channel_sessions", allowPlatformAdmin: true });
  if (!auth.ok) return auth.response;
  if (await isMfaOutstanding()) return fail("mfa_required", "Confirm two-step verification.", 403, { requestId });
  const waha = getWahaClient(); if (!waha) return fail("waha_not_configured", "The connection service is unavailable. Try again.", 503, { requestId });
  try {
    const result = await connectWahaChannel(await createClient(), createAdminClient(), waha, {
      organizationId: auth.org.orgId, idempotencyKey: req.headers.get("Idempotency-Key") ?? "",
      userId: auth.user.id, requestId, onboarding: true, restart: new URL(req.url).searchParams.get("restart") === "1",
    });
    return ok({ status: result.channel.status, session: result.channel.waha_session_name, channel_session_id: result.channel.id }, { requestId });
  } catch (error) {
    const rateLimit = traduzirLimiteDoPlano(error, auth.user.idioma);
    if (rateLimit) return fail(rateLimit.code, rateLimit.message, 409, { requestId, details: rateLimit.details });
    if (error instanceof ChannelConnectionError) return fail(error.code,
      error.code === "connection_in_progress" ? "The connection is still being prepared. Wait and try again."
        : error.code === "connection_session_name_too_long" ? "This connection's identifier exceeds the limit WhatsApp accepts. Nothing was created on WhatsApp — update the system and try again."
        : "Couldn't complete the connection. Try again or repair the number in Connections.",
      error.status, { requestId, details: error.technical });
    return fail("internal_error", "We couldn't complete the connection. Try again.", 500, { requestId });
  }
}
