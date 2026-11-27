import { requireSupportWrite } from "@/lib/impersonate/support";
/** GET /api/v1/channels/graph-partner — connection status + what to paste into the provider. */
import { randomBytes, randomUUID } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { canalGraphParceiroLigado, GRAPH_PARTNER_LABEL } from "@/lib/channels/graph-parceiro/credentials";
import {
  findGraphPartnerSession,
  saveGraphPartnerSession,
  saveGraphPartnerSigningSecret,
} from "@/lib/channels/graph-parceiro/session";
import { validateGraphPartnerCredentials } from "@/lib/channels/graph-parceiro/validate-credentials";
import { PREFIXO_DO_SEGREDO } from "@/lib/channels/graph-parceiro/webhook";
import { traduzir } from "@/lib/i18n/dicionario";
import { traduzirLimiteDoPlano } from "@/lib/cobranca/limites";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptWebhookSecret, encryptWebhookSecret } from "@/lib/webhooks/secrets";
import { basePublicaDaInstalacao } from "@/lib/webhooks/url-publica";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const connectSchema = z.object({ token: z.string().trim().min(20).max(500) });
const secretSchema = z.object({
  signing_secret: z.string().trim().min(16).max(500).startsWith(PREFIXO_DO_SEGREDO),
});

function doesNotExist(requestId: string): NextResponse {
  return fail("not_found", "not found", 404, { requestId });
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const requestId = randomUUID();
  if (!canalGraphParceiroLigado()) return doesNotExist(requestId);
  // Connecting a channel moves money and exposes the company's account: an owner's decision.
  const authz = await requireRole("admin", { requestId, resource: "channels_graph_partner" });
  if (!authz.ok) return authz.response;

  const admin = createAdminClient();
  const session = await findGraphPartnerSession(admin, authz.org.orgId);
  const active = session && !session.archivedAt ? session : null;

  // Decrypt only to answer YES or NO: the secret itself never leaves here.
  const secret = active?.webhookSecretEncrypted
    ? await decryptWebhookSecret(admin, active.webhookSecretEncrypted)
    : null;

  return ok(
    {
      label: GRAPH_PARTNER_LABEL,
      connected: Boolean(active),
      channel_session_id: active?.id ?? null,
      has_token: Boolean(active?.hasToken),
      has_signing_secret: Boolean(secret?.startsWith(PREFIXO_DO_SEGREDO)),
      phone_number_id: active?.phoneNumberId ?? null,
      waba_id: active?.wabaId ?? null,
      display_name: active?.displayName ?? null,
      phone_number: active?.phoneNumber ?? null,
      status: active?.status ?? null,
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
  if (!canalGraphParceiroLigado()) return doesNotExist(requestId);
  const authz = await requireRole("admin", { requestId, resource: "channels_graph_partner" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const orgId = authz.org.orgId;

  const parsed = connectSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_request", t("Enter the partner provider's token."), 422, { requestId });
  }

  // Validates BEFORE saving: saving first and finding out later means the operator
  // thinking it connected until the first message that doesn't go out.
  const validation = await validateGraphPartnerCredentials({ token: parsed.data.token });
  if (!validation.ok) return fail("invalid_request", validation.motivo, 422, { requestId });

  const admin = createAdminClient();
  const encryptedToken = await encryptWebhookSecret(admin, parsed.data.token);
  // Temporary and random, NEVER `whsec_`: inbound refuses everything until the
  // operator pastes the secret from the dashboard (see `saveGraphPartnerSession`).
  const encryptedPlaceholder = await encryptWebhookSecret(admin, randomBytes(32).toString("hex"));
  if (!encryptedToken || !encryptedPlaceholder) {
    // Without encryption, saving the token in plaintext would be worse than refusing.
    return fail(
      "invalid_request",
      t("encryption unavailable on this installation — the key wasn't saved"),
      422,
      { requestId },
    );
  }

  const existing = await findGraphPartnerSession(admin, orgId);
  const phoneNumber = validation.displayPhoneNumber
    ? `+${validation.displayPhoneNumber.replace(/\D/g, "")}`
    : null;
  // The provider name only labels the connection; after that, the operator owns the name
  // (Rename), and saving the token again doesn't erase it.
  const displayName = existing?.displayName || (validation.verifiedName ?? GRAPH_PARTNER_LABEL);

  const { error, channelSessionId } = await saveGraphPartnerSession(admin, {
    organizationId: orgId,
    existente: existing,
    phoneNumberId: validation.phoneNumberId,
    wabaId: validation.wabaId,
    tokenEncrypted: encryptedToken,
    segredoProvisorioCifrado: encryptedPlaceholder,
    phoneNumber,
    displayName,
    userId: authz.user.id,
    requestId,
  });
  if (error) {
    // `saveGraphPartnerSession` returns only the message: that's what carries the plan limit.
    const limit = traduzirLimiteDoPlano(error, authz.user.idioma);
    if (limit) return fail(limit.code, limit.message, 409, { requestId, details: limit.details });
    return fail("internal_error", error, 500, { requestId });
  }

  // Reactivating an archived channel is already audited by `reactivateChannelSession`
  // (`channel.reactivated`); this records the new connection and token change.
  if (!existing?.archivedAt) {
    void audit({
      action: "channel.connected",
      actorUserId: authz.user.id,
      organizationId: orgId,
      resourceType: "channel_session",
      resourceId: channelSessionId,
      requestId,
      metadata: { canal: "graph_partner", etapa: "token", phone_number: phoneNumber },
    });
  }

  return ok(
    { connected: true, phone_number: phoneNumber, display_name: displayName },
    { requestId },
  );
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  if (!canalGraphParceiroLigado()) return doesNotExist(requestId);
  const authz = await requireRole("admin", { requestId, resource: "channels_graph_partner" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const orgId = authz.org.orgId;

  const parsed = secretSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail(
      "invalid_request",
      t("Paste the signing secret from the provider's dashboard (starts with whsec_)."),
      422,
      { requestId },
    );
  }

  const admin = createAdminClient();
  const session = await findGraphPartnerSession(admin, orgId);
  if (!session || session.archivedAt) {
    return fail("state_conflict", t("Connect the number with the token before saving the secret."), 409, {
      requestId,
    });
  }

  const encrypted = await encryptWebhookSecret(admin, parsed.data.signing_secret);
  if (!encrypted) {
    return fail(
      "invalid_request",
      t("encryption unavailable on this installation — the key wasn't saved"),
      422,
      { requestId },
    );
  }

  const { error } = await saveGraphPartnerSigningSecret(admin, {
    organizationId: orgId,
    channelSessionId: session.id,
    secretEncrypted: encrypted,
  });
  if (error) return fail("internal_error", error, 500, { requestId });

  void audit({
    action: "channel.connected",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "channel_session",
    resourceId: session.id,
    requestId,
    metadata: { canal: "graph_partner", etapa: "assinatura_do_webhook" },
  });

  return ok({ has_signing_secret: true }, { requestId });
}
