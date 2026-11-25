import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/channels/official/webhook — "retry" webhook registration. */
import { randomUUID } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ARCHIVED_AT, queryTolerantToMissingArchived } from "@/lib/channels/archived";
import { CHANNEL_PROVIDER_META } from "@/lib/channels/capabilities";
import { registrarWebhookDaSessao } from "@/lib/channels/meta/webhook-da-sessao";
import { createAdminClient } from "@/lib/supabase/admin";
import { basePublicaDoWebhookMeta } from "@/lib/webhooks/url-publica";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const COLUMNS =
  "id, meta_phone_number_id, meta_waba_id, meta_token_encrypted, webhook_path_token";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "channels_official_webhook" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;

  const admin = createAdminClient();
  const queryRows = () =>
    admin
      .from("channel_sessions")
      .select(COLUMNS)
      .eq("organization_id", orgId)
      .eq("provider", CHANNEL_PROVIDER_META);

  // Only the LIVE session: reapplying the webhook for an archived channel would point Meta to
  // a URL whose `webhook_path_token` has already been rotated — in other words, it would register a …
  const { data } = await queryTolerantToMissingArchived(
    () => queryRows().is(ARCHIVED_AT, null).maybeSingle(),
    () => queryRows().maybeSingle(),
  );

  const session = data as {
    id: string;
    meta_phone_number_id: string | null;
    meta_waba_id: string | null;
    meta_token_encrypted: string | null;
    webhook_path_token: string | null;
  } | null;

  if (!session || !session.meta_phone_number_id || !session.meta_waba_id || !session.meta_token_encrypted) {
    return fail("invalid_request", "no_meta_channel", 422, { requestId });
  }
  if (!session.webhook_path_token) {
    // A session without a path token is a session migration 0099 (or the
    // INSERT generator) missed: without it, there's no URL to register.
    return fail("invalid_request", "channel_without_webhook_path", 422, { requestId });
  }

  const outcome = await registrarWebhookDaSessao({
    admin,
    channelSessionId: session.id,
    phoneNumberId: session.meta_phone_number_id,
    wabaId: session.meta_waba_id,
    tokenCifrado: session.meta_token_encrypted,
    webhookPathToken: session.webhook_path_token,
    base: basePublicaDoWebhookMeta(req),
    requestId,
  });

  // 200 even when Meta refused: the ATTEMPT was made, and the outcome is a state
  // (with a reason), not a request error.
  return ok({
    registrado: outcome.registrado,
    url: outcome.url,
    erro: outcome.erro,
    em: outcome.em,
    callbackUrl: `${basePublicaDoWebhookMeta(req)}/api/v1/webhooks/meta/${session.webhook_path_token}`,
  });
}
