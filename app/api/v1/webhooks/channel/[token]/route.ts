/** POST /api/v1/webhooks/channel/[token] — entry by token, for any channel. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { ARCHIVED_AT, queryTolerantToMissingArchived } from "@/lib/channels/archived";
import { acceptsInboundWebhook } from "@/lib/channels/inbound";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

import { processarEntradaDoCanal } from "../../_entrada-do-canal";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ token: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { token } = await ctx.params;

  // A short token was never issued by us. 404 and not 401: whoever scans URLs does not
  // need to know the route exists.
  if (!token || token.length < 8) {
    return fail("not_found", "unknown webhook token", 404, { requestId });
  }

  const rawBody = await req.text();
  const admin = createAdminClient();

  const { data } = await queryTolerantToMissingArchived(
    () =>
      admin
        .from("channel_sessions")
        .select(`id, organization_id, provider, display_name, phone_number, webhook_secret_encrypted, ${ARCHIVED_AT}`)
        .eq("webhook_path_token", token)
        .maybeSingle(),
    () =>
      admin
        .from("channel_sessions")
        .select("id, organization_id, provider, display_name, phone_number, webhook_secret_encrypted")
        .eq("webhook_path_token", token)
        .maybeSingle(),
  );

  const session = data as {
    id: string;
    organization_id: string;
    provider: string;
    display_name: string | null;
    phone_number: string | null;
    webhook_secret_encrypted: unknown;
    archived_at?: string | null;
  } | null;

  if (!session) return fail("not_found", "unknown webhook token", 404, { requestId });

  // An archived channel does not ingest: the user asked for it to be deleted, and accepting an event
  // in flight would resurrect the conversation in the inbox with the operator unable to answer.
  if (session.archived_at) {
    return ok({ status: "ignored", reason: "canal_arquivado" }, { requestId });
  }

  if (!acceptsInboundWebhook(session.provider)) {
    return fail("invalid_request", "provider_mismatch", 400, { requestId });
  }

  const encrypted = session.webhook_secret_encrypted;
  const secret = encrypted ? await decryptWebhookSecret(admin, encrypted as string) : null;

  return processarEntradaDoCanal(admin, {
    sessao: session,
    rawBody,
    headers: req.headers,
    secret,
    requestId,
  });
}
