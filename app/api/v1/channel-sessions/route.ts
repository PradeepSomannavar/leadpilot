import { requireSupportWrite } from "@/lib/impersonate/support";
/** GET /api/v1/channel-sessions — lists the organization's WhatsApp channels (from the DB). */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { connectWahaChannel, ChannelConnectionError } from "@/lib/channels/connect-waha";
import { createAdminClient } from "@/lib/supabase/admin";
import { isMfaOutstanding } from "@/lib/auth/server";
import { ok, fail } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { apiActiveOrganization, requireRole } from "@/lib/auth/require-role";
import { ARCHIVED_AT, queryTolerantToMissingArchived } from "@/lib/channels/archived";
import { PROVIDERS_DE_MENSAGEM } from "@/lib/channels/capabilities";
import { createChannelSchema } from "@/lib/schemas/channels";
import { createClient } from "@/lib/supabase/server";
import { getWahaClient } from "@/lib/waha/client";
import { traduzir } from "@/lib/i18n/dicionario";
import { traduzirLimiteDoPlano } from "@/lib/cobranca/limites";

export const dynamic = "force-dynamic";

export const CHANNEL_COLUMNS =
  "id, provider, waha_session_name, display_name, phone_number, status, status_reason, last_health_check_at, last_status_change_at, daily_message_limit, is_warmup_complete, created_at, metadata";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const user = await loadAuthUser();
  if (!user) return fail("unauthenticated", "Auth required.", 401, { requestId });
  const activeResult = await apiActiveOrganization(user, requestId);
  if (!activeResult.ok) return activeResult.response;
  const activeOrg = activeResult.org;
  if (!activeOrg) return fail("forbidden_tenant", "No active organization.", 403, { requestId });

  const supabase = await createClient();
  const base = () =>
    supabase
      .from("channel_sessions")
      .select(CHANNEL_COLUMNS)
      .eq("organization_id", activeOrg.orgId)
      // Only MESSAGE channels. The voice-call row (spec 18) lives in the same
      // table, has its own card in Connections, and has no `waha_session_name` or
      // phone number: including it here would add a nameless entry to the inbox selector and
      // sidebar, with no monitored status and nowhere to send messages.
      .in("provider", [...PROVIDERS_DE_MENSAGEM]);
  // Archived channels survive only as anchors for RESTRICT foreign keys
  // (`conversations/messages`). To the user, they have been deleted.
  const { data, error, schemaOutdated } = await queryTolerantToMissingArchived(
    () => base().is(ARCHIVED_AT, null).order("created_at", { ascending: true }),
    () => base().order("created_at", { ascending: true }),
  );
  if (error) return fail("internal_error", error.message, 500, { requestId });

  return ok((data ?? []).map(withoutInternalConfiguration), {
    requestId,
    ...(schemaOutdated ? { meta: { schema_outdated: true } } : {}),
  });
}

/**
 * This list is for ANY member (inbox selector, sidebar), and the channel's
 * `metadata` stores settings that not everyone should see — the list of …
 */
function withoutInternalConfiguration<T extends { metadata?: unknown }>(channel: T): T {
  const m = channel.metadata as Record<string, unknown> | null | undefined;
  return { ...channel, metadata: { disabled: m?.disabled === true } };
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", {
    requestId,
    resource: "channel_sessions",
    allowPlatformAdmin: true,
  });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user, org: activeOrg } = authz;
  if (await isMfaOutstanding()) return fail("mfa_required", t("Confirm two-step verification."), 403, { requestId });

  const waha = getWahaClient();
  if (!waha) {
    return fail(
      "waha_not_configured",
      t("WhatsApp (WAHA) isn't configured in this environment: WAHA_API_BASE_URL and/or WAHA_API_KEY are missing. Configure them and try again."),
      503,
      { requestId },
    );
  }

  let raw: unknown = {};
  try {
    raw = await req.json();
  } catch {
    raw = {};
  }
  const parsed = createChannelSchema.safeParse(raw ?? {});
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  try {
    const result = await connectWahaChannel(await createClient(), createAdminClient(), waha, {
      organizationId: activeOrg.orgId, idempotencyKey: req.headers.get("Idempotency-Key") ?? "",
      userId: user.id, requestId, displayName: parsed.data.display_name,
    });
    return ok(result.channel, { requestId, status: result.replay ? 200 : 201 });
  } catch (error) {
    const planLimit = traduzirLimiteDoPlano(error, authz.user.idioma);
    if (planLimit) return fail(planLimit.code, planLimit.message, 409, { requestId, details: planLimit.details });
    if (error instanceof ChannelConnectionError) return fail(error.code,
      error.code === "connection_in_progress" ? t("The connection is still being prepared. Wait and try again.")
        : error.code === "connection_session_name_too_long" ? t("This connection's identifier exceeds the limit WhatsApp accepts. Nothing was created on WhatsApp — update the system and try again.")
        : t("Couldn't complete the connection. Open Connections to try again or repair the number."),
      error.status, { requestId, details: error.technical });
    return fail("internal_error", t("We couldn't complete the connection. Try again."), 500, { requestId });
  }
}
