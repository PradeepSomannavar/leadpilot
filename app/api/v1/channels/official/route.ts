import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  /api/v1/channels/official — official connection status + what to paste into Meta.
 * POST /api/v1/channels/official — VALIDATES the credential and only then saves.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ARCHIVED_AT, queryTolerantToMissingArchived } from "@/lib/channels/archived";
import { CHANNEL_PROVIDER_META } from "@/lib/channels/capabilities";
import { appDaMeta, appDaMetaDoAmbiente } from "@/lib/channels/meta/app";
import { metaGraphBase } from "@/lib/channels/meta/credentials";
import {
  ORIGEM_DO_TOKEN_MANUAL,
  ROTULOS_DA_ORIGEM,
  lerOrigemDaConexao,
  registrarOrigemDaConexao,
} from "@/lib/channels/meta/origem-da-conexao";
import { validateMetaCredentials } from "@/lib/channels/meta/validate-credentials";
import {
  COLUNAS_DO_DESFECHO_DO_WEBHOOK,
  registrarWebhookDaSessao,
} from "@/lib/channels/meta/webhook-da-sessao";
import { reactivateChannelSession } from "@/lib/channels/reactivate";
import { createAdminClient } from "@/lib/supabase/admin";
import { metadataInicialDoCanal } from "@/lib/ai/elegibilidade/pre-go-live";
import { encryptWebhookSecret } from "@/lib/webhooks/secrets";
import { basePublicaDoWebhookMeta } from "@/lib/webhooks/url-publica";
import { traduzir } from "@/lib/i18n/dicionario";
import { traduzirLimiteDoPlano } from "@/lib/cobranca/limites";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const connectSchema = z.object({
  phone_number_id: z.string().min(5),
  waba_id: z.string().min(5),
  token: z.string().min(20),
});

interface RecordedOutcome {
  meta_webhook_override_uri: string | null;
  meta_webhook_override_erro: string | null;
  meta_webhook_override_em: string | null;
}

/** This session's webhook registration outcome, read in a SEPARATE query. */
async function readWebhookOutcome(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
  channelSessionId: string,
): Promise<RecordedOutcome | null> {
  const { data, error } = await admin
    .from("channel_sessions")
    .select(COLUNAS_DO_DESFECHO_DO_WEBHOOK)
    .eq("organization_id", orgId)
    .eq("id", channelSessionId)
    .maybeSingle();
  if (error) return null;
  return data as RecordedOutcome | null;
}

/** The verification token this screen may SHOW — and where the valid one comes from. */
async function verificationTokenForScreen(): Promise<{
  verifyToken: string | null;
  verifyTokenOrigem: "ambiente" | "instalacao" | null;
}> {
  const { verifyToken: inEffect } = await appDaMeta();
  if (!inEffect) return { verifyToken: null, verifyTokenOrigem: null };
  if (inEffect === appDaMetaDoAmbiente().verifyToken) {
    return { verifyToken: inEffect, verifyTokenOrigem: "ambiente" };
  }
  return { verifyToken: null, verifyTokenOrigem: "instalacao" };
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "channels_official" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;

  const admin = createAdminClient();
  // An ARCHIVED channel doesn't count as connected. The row survives deletion as an
  // FK anchor, and without this filter the screen said "connected" (with the URL of …
  const queryRows = () =>
    admin
      .from("channel_sessions")
      .select("id, meta_phone_number_id, meta_waba_id, meta_token_encrypted, phone_number, display_name, webhook_path_token, status")
      .eq("organization_id", orgId)
      .eq("provider", CHANNEL_PROVIDER_META);
  const { data } = await queryTolerantToMissingArchived(
    () => queryRows().is(ARCHIVED_AT, null).maybeSingle(),
    () => queryRows().maybeSingle(),
  );

  const base = basePublicaDoWebhookMeta(req);
  const outcome = data?.id ? await readWebhookOutcome(admin, orgId, data.id) : null;
  // In a SEPARATE query, for the same reason as the outcome: a database predating 9328
  // would reject the entire select when it saw the origin column.
  const origem = data?.id
    ? await lerOrigemDaConexao(admin, { organizationId: orgId, channelSessionId: data.id })
    : null;
  return ok({
    connected: Boolean(data),
    channel_session_id: data?.id ?? null,
    // `hasToken` instead of the token: once saved, the screen shows that it EXISTS, never
    // what it is. Returning the secret to prefill the field would leak it on every render.
    hasToken: Boolean(data?.meta_token_encrypted),
    /** WHERE this connection came from (#4074): `embedded_signup` or `token_manual`. */
    origem: origem?.ok
      ? { valor: origem.origem, rotulo: origem.rotulo, inferida: origem.inferida }
      : null,
    phoneNumberId: data?.meta_phone_number_id ?? null,
    wabaId: data?.meta_waba_id ?? null,
    /** Public Graph API base URL — for the operator to reuse in another system. */
    endpoint: data ? metaGraphBase() : null,
    displayName: data?.display_name ?? null,
    phoneNumber: data?.phone_number ?? null,
    status: data?.status ?? null,
    /** What the operator needs to paste from OUR side into Meta's dashboard. */
    webhook: data
      ? {
          callbackUrl: `${base}/api/v1/webhooks/meta/${data.webhook_path_token}`,
          ...(await verificationTokenForScreen()),
          // The gateway for someone who CAN open the installation screen — same rule as the
          // link to `/admin/google` in Calendar.
          configurarEm: authz.user.is_platform_admin && !authz.user.support ? "/admin/meta" : null,
          // `smb_message_echoes`: what the business sends through the WhatsApp Business app
          // from a number in coexistence.
          fields: [
            "messages",
            "message_template_status_update",
            "smb_message_echoes",
            "smb_app_state_sync",
          ],
        }
      : null,
    /**
     * And what the installation has already done on its OWN (F1 slice): is this number's webhook
     * registered in Meta yet? `registered:
     */
    webhookRegistro: data
      ? {
          registrado:
            Boolean(outcome?.meta_webhook_override_uri) && !outcome?.meta_webhook_override_erro,
          url: outcome?.meta_webhook_override_uri ?? null,
          erro: outcome?.meta_webhook_override_erro ?? null,
          em: outcome?.meta_webhook_override_em ?? null,
        }
      : null,
  });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "channels_official" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const orgId = authz.org.orgId;
  const userId = authz.user.id;

  const parsed = connectSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_request", t("phone_number_id, waba_id, and token are required"), 422, {
      requestId,
    });
  }
  const { phone_number_id, waba_id, token } = parsed.data;

  // VALIDATES BEFORE SAVING — the route doesn't know who it is talking to; it asks whether the
  // credential is valid and the channel responds.
  const validation = await validateMetaCredentials({
    phoneNumberId: phone_number_id,
    token,
    wabaId: waba_id,
  });
  if (!validation.ok) {
    return fail("invalid_request", validation.motivo, 422, { requestId });
  }

  const admin = createAdminClient();
  const encrypted = await encryptWebhookSecret(admin, token);
  if (!encrypted) {
    // Without the encryption GUC configured, saving the token in plaintext would be worse than
    // refusing. The operator needs to know a server setting is missing.
    return fail(
      "invalid_request",
      t("encryption unavailable on this installation (GUC app.nuvemshop_oauth_key missing) — the token wasn't saved"),
      422,
      { requestId },
    );
  }

  // The lookup does NOT filter `archived_at`: a deleted official channel is exactly what this
  // POST needs to find to bring it back.
  const findExisting = (columns: string) =>
    admin
      .from("channel_sessions")
      .select(columns)
      .eq("organization_id", orgId)
      .eq("provider", CHANNEL_PROVIDER_META)
      .maybeSingle();
  const { data: rawExisting } = await queryTolerantToMissingArchived(
    () => findExisting(`id, ${ARCHIVED_AT}, webhook_path_token, display_name`),
    () => findExisting("id, webhook_path_token, display_name"),
  );
  const existing = rawExisting as {
    id: string;
    archived_at?: string | null;
    webhook_path_token?: string | null;
    display_name?: string | null;
  } | null;

  const row = {
    organization_id: orgId,
    provider: CHANNEL_PROVIDER_META,
    meta_phone_number_id: phone_number_id,
    meta_waba_id: waba_id,
    meta_token_encrypted: encrypted,
    phone_number: validation.displayPhoneNumber ? `+${validation.displayPhoneNumber.replace(/\D/g, "")}` : null,
    // The provider name only labels the connection; after that, the operator owns the name
    // (Rename), and saving the credential again doesn't erase it.
    display_name: existing?.display_name || (validation.verifiedName ?? "Official channel"),
    status: "WORKING",
  };

  // Use `update` when it already exists instead of upsert: the unique constraint on (org,
  // phone_number) isn't a suitable `ON CONFLICT` arbiter here.
  let sessionId: string | null = existing?.id ?? null;
  let webhookPathToken: string | null = existing?.webhook_path_token ?? null;
  let error: { message?: string | null } | null = null;

  if (existing) {
    ({ error } = await reactivateChannelSession(
      admin,
      {
        organizationId: orgId,
        channelSessionId: existing.id,
        archivedAt: existing.archived_at ?? null,
      },
      row,
      {
        userId: userId,
        requestId,
        metadata: { provider: CHANNEL_PROVIDER_META, phone_number: row.phone_number },
      },
    ));
  } else {
    // phone_number) isn't a suitable `ON CONFLICT` arbiter here.
    // `select("id, webhook_path_token")` because the webhook registration just below
    const inserida = await admin
      .from("channel_sessions")
      .insert({
        ...row,
        webhook_secret_encrypted: encrypted,
        metadata: metadataInicialDoCanal(),
      })
      .select("id, webhook_path_token")
      .maybeSingle();
    error = inserida.error;
    sessionId = inserida.data?.id ?? null;
    webhookPathToken = inserida.data?.webhook_path_token ?? null;
  }

  if (error) {
    // needs BOTH:
    const planLimit = traduzirLimiteDoPlano(error, authz.user.idioma);
    if (planLimit) return fail(planLimit.code, planLimit.message, 409, { requestId, details: planLimit.details });
    return fail("internal_error", error.message ?? "channel_session_write_failed", 500, {
      requestId,
    });
  }

  // Resurrecting or creating a channel above the plan limit: the channel trigger refuses it (billing spec §5).
  // This route is the MANUALLY PASTED TOKEN path, and its origin is a code constant —
  const origem =
    sessionId !== null
      ? await registrarOrigemDaConexao(admin, {
          organizationId: orgId,
          channelSessionId: sessionId,
          origem: ORIGEM_DO_TOKEN_MANUAL,
        })
      : null;

  // AFTER saving, never before: Meta's verification GET arrives as soon as the override is registered
  // and looks up the session by `webhook_path_token` …
  const webhook =
    sessionId && webhookPathToken
      ? await registrarWebhookDaSessao({
          admin,
          channelSessionId: sessionId,
          phoneNumberId: phone_number_id,
          wabaId: waba_id,
          tokenCifrado: encrypted,
          webhookPathToken,
          base: basePublicaDoWebhookMeta(req),
          requestId,
        })
      : null;

  return ok({
    connected: true,
    displayName: row.display_name,
    phoneNumber: row.phone_number,
    /** `false` doesn't undo the connection: a database predating 9328 lacks the column. */
    origemGravada: Boolean(origem?.gravada),
    origem: { valor: ORIGEM_DO_TOKEN_MANUAL, rotulo: ROTULOS_DA_ORIGEM[ORIGEM_DO_TOKEN_MANUAL] },
    /** `registered: false` does NOT undo the connection — the channel can send; delivery is missing. */
    webhookRegistro: webhook
      ? { registrado: webhook.registrado, url: webhook.url, erro: webhook.erro, em: webhook.em }
      : null,
  });
}
