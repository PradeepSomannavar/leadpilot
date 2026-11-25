import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  /api/v1/channels/partner — credential-based connection status + what to paste into the provider.
 * POST /api/v1/channels/partner — VALIDATES the credential and only then saves.
 */
import { randomBytes, randomUUID } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { umCliqueDisponivel } from "@/lib/channels/conexao-um-clique";
import {
  PARTNER_CHANNEL_LABEL,
  findPartnerSession,
  partnerEndpoint,
  registrarWebhookDoNumero,
  savePartnerSession,
  segredoAtualDoWebhook,
  validatePartnerCredentials,
} from "@/lib/channels/connect";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptWebhookSecret } from "@/lib/webhooks/secrets";
import { basePublicaDaInstalacao } from "@/lib/webhooks/url-publica";
import { traduzir } from "@/lib/i18n/dicionario";
import { traduzirLimiteDoPlano } from "@/lib/cobranca/limites";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const connectSchema = z.object({
  account_id: z.string().trim().min(1).max(200),
  api_key: z.string().trim().min(8).max(500),
});

/** Public address of this installation — what the operator pastes into the provider. */
function urlDoWebhook(req: NextRequest, token: string): string {
  return `${basePublicaDaInstalacao(req)}/api/v1/webhooks/channel/${token}`;
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const requestId = randomUUID();
  // Connecting a channel moves money and exposes the company's account: it's the owner's
  // decision, not the attendant's.
  const authz = await requireRole("admin", { requestId, resource: "channels_partner" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;

  const session = await findPartnerSession(createAdminClient(), orgId);
  const connected = !!session && !session.archivedAt;
  const oneClick = await umCliqueDisponivel();

  return ok(
    {
      label: PARTNER_CHANNEL_LABEL,
      connected: connected,
      channel_session_id: connected ? session.id : null,
      account_id: connected ? session.accountId : null,
      phone_number: connected ? session.phoneNumber : null,
      display_name: connected ? session.displayName : null,
      status: connected ? session.status : null,
      // The defect of a number that's down (doesn't receive, restricted sending): the screen says so
      // on the card. Stable code, never provider text.
      status_reason: connected ? session.statusReason : null,
      // Whether it exists, not what it is.
      has_api_key: connected ? session.hasApiKey : false,
      /** Partner's base endpoint — for the operator to reuse in another system. */
      endpoint: connected ? partnerEndpoint() : null,
      webhook_url:
        connected && session.webhookPathToken ? urlDoWebhook(req, session.webhookPathToken) : null,
      /** The installation has an account with the provider: the screen offers one-click connection. */
      um_clique: oneClick,
      pela_instalacao: connected ? session.pelaInstalacao : false,
      webhook_automatico: connected ? session.webhookId !== null : false,
    },
    { requestId },
  );
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  // Connecting a channel moves money and exposes the company's account: it's the owner's
  // decision, not the attendant's.
  const authz = await requireRole("admin", { requestId, resource: "channels_partner" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const orgId = authz.org.orgId;

  const parsed = connectSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_request", t("account_id and api_key are required"), 422, { requestId });
  }

  // The route doesn't know who it's talking to: it asks whether the credential is valid, and the channel answers.
  const v = await validatePartnerCredentials({
    accountId: parsed.data.account_id,
    apiKey: parsed.data.api_key,
  });
  if (!v.ok) return fail("invalid_request", v.reason, 422, { requestId });

  const admin = createAdminClient();
  const existing = await findPartnerSession(admin, orgId);
  // One-click connection uses the INSTALLATION's account, and the number is on
  // its bill:
  if (existing && !existing.archivedAt && existing.pelaInstalacao) {
    return fail(
      "state_conflict",
      t("This number was connected by the installation. To use your key, delete the current connection in Connections first."),
      409,
      { requestId },
    );
  }
  const encryptedKey = await encryptWebhookSecret(admin, parsed.data.api_key);
  // Webhook secret: it authenticates what COMES IN. Without it, the inbound route
  // refuses everything — the right behavior, but the channel would be silent.
  const sameNumber =
    !!existing && !existing.archivedAt && existing.accountId === parsed.data.account_id.trim();
  const currentSecret =
    sameNumber && existing ? await segredoAtualDoWebhook(admin, orgId, existing.id) : null;
  const webhookSecret = currentSecret ?? randomBytes(32).toString("hex");
  const encryptedSecret = await encryptWebhookSecret(admin, webhookSecret);

  if (!encryptedKey || !encryptedSecret) {
    // Without the encryption GUC, saving the key in plaintext would be worse than refusing. The
    // operator needs to know a server setting is missing.
    return fail(
      "invalid_request",
      t("encryption unavailable on this installation — the key wasn't saved"),
      422,
      { requestId },
    );
  }

  // Reconnecting over a deleted channel RESURRECTS the row, and the webhook token
  // is preserved so it won't invalidate what's already pasted on the other side.
  const token = existing?.webhookPathToken ?? randomBytes(16).toString("hex");
  // The provider name only labels the connection; after that, the operator owns the name
  // (Rename), and saving the credential again doesn't erase it.
  const displayName = existing?.displayName || (v.displayName ?? PARTNER_CHANNEL_LABEL);

  const { error, id } = await savePartnerSession(admin, {
    organizationId: orgId,
    existingId: existing?.id ?? null,
    accountId: parsed.data.account_id.trim(),
    credencial: { tipo: "propria", apiKeyEncrypted: encryptedKey },
    webhookPathToken: token,
    webhookSecretEncrypted: encryptedSecret,
    phoneNumber: v.phoneNumber ? `+${v.phoneNumber.replace(/\D/g, "")}` : null,
    displayName,
  });
  if (error) {
    // `savePartnerSession` returns only the message: that's what carries the plan limit.
    const planLimit = traduzirLimiteDoPlano(error, authz.user.idioma);
    if (planLimit) return fail(planLimit.code, planLimit.message, 409, { requestId, details: planLimit.details });
    return fail("internal_error", error, 500, { requestId });
  }

  const webhookId = id
    ? await registrarWebhookDoNumero(admin, {
        organizationId: orgId,
        sessionId: id,
        apiKey: parsed.data.api_key,
        accountId: parsed.data.account_id.trim(),
        url: urlDoWebhook(req, token),
        segredo: webhookSecret,
        segredoNovo: currentSecret === null,
      })
    : null;

  void audit({
    action: "channel.connected",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "channel_session",
    resourceId: id,
    requestId,
    metadata: { canal: "parceiro", modo: "chave_propria", webhook: webhookId ? "registrado" : "manual" },
  });

  return ok(
    {
      connected: true,
      phone_number: v.phoneNumber ? `+${v.phoneNumber.replace(/\D/g, "")}` : null,
      display_name: displayName,
      quality_rating: v.qualityRating,
      webhook_url: urlDoWebhook(req, token),
      webhook_automatico: webhookId !== null,
      // Returned ONCE, and only when the operator needs to paste it into the provider: with the
      // webhook registered by the route, there's nothing to paste.
      webhook_secret: webhookId ? null : webhookSecret,
    },
    { requestId },
  );
}
