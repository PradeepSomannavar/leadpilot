import { randomUUID } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import {
  acharSessaoDoRobo,
  conectarRobo,
  ROTULO_DO_CANAL,
} from "@/lib/channels/bot/connect";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { basePublicaDaInstalacao } from "@/lib/webhooks/url-publica";

/**
 * GET  /api/v1/channels/bot — bot connection status.
 * POST /api/v1/channels/bot — VALIDATES the token, registers the webhook, and only then saves.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const connectSchema = z.object({ token: z.string().trim().min(20).max(200) });

export async function GET(req: NextRequest): Promise<NextResponse> {
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "channels_bot" });
  if (!authz.ok) return authz.response;

  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "canal_bot"))) return fail("not_found", "Not found", 404, { requestId });
  const session = await acharSessaoDoRobo(admin, authz.org.orgId);
  const active = session && !session.archivedAt ? session : null;

  return ok(
    {
      label: ROTULO_DO_CANAL,
      connected: Boolean(active),
      channel_session_id: active?.id ?? null,
      bot_id: active?.botId ?? null,
      display_name: active?.displayName ?? null,
      status: active?.status ?? null,
      has_token: Boolean(active?.hasToken),
      webhook_url: active?.webhookPathToken
        ? `${basePublicaDaInstalacao(req)}/api/v1/webhooks/channel/${active.webhookPathToken}`
        : null,
    },
    { requestId },
  );
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  // Connecting a channel exposes the company's account: an owner's decision.
  const authz = await requireRole("admin", { requestId, resource: "channels_bot" });
  if (!authz.ok) return authz.response;

  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "canal_bot"))) return fail("not_found", "Not found", 404, { requestId });

  const parsed = connectSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_request", "Enter the bot token (@BotFather).", 422, { requestId });
  }

  const orgId = authz.org.orgId;
  let existing;
  try {
    existing = await acharSessaoDoRobo(admin, orgId);
  } catch (err) {
    return fail("internal_error", err instanceof Error ? err.message : "lookup_failed", 500, { requestId });
  }

  const result = await conectarRobo(admin, {
    organizationId: orgId,
    token: parsed.data.token,
    existente: existing,
    webhookUrlBase: basePublicaDaInstalacao(req),
    userId: authz.user.id,
    requestId,
  });
  if (!result.ok) {
    return fail("invalid_request", result.reason, result.status, { requestId });
  }

  // Reactivating an archived channel is already audited by `reactivateChannelSession`.
  if (!existing?.archivedAt) {
    void audit({
      action: "channel.connected",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "channel_session",
      resourceId: result.channelSessionId,
      requestId,
      // NEVER the token: the bot id is public within the platform and is enough for
      // anyone investigating.
      metadata: { canal: "bot", bot_id: result.bot.id },
    });
  }

  return ok(
    {
      connected: true,
      bot_id: result.bot.id,
      bot_username: result.bot.username,
      display_name: result.bot.firstName,
      webhook_url: result.webhookUrl,
    },
    { requestId },
  );
}
