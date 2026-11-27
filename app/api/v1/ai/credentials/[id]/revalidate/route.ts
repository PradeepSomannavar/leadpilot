import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/ai/credentials/:id/revalidate (admin) */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { byteaToBuffer, decryptKey } from "@/lib/crypto/aes_gcm";
import { validateProviderKey } from "@/lib/ai/provider-validators";
import { lerBaseUrlDaCredencial } from "@/lib/ai/credenciais/guardar";
import { fecharAvisoDaAssinatura } from "@/lib/ai/credenciais/aviso-da-assinatura";
import {
  FalhaAoListarModelosDaAssinatura,
  listarModelosDaAssinatura,
} from "@/lib/ai/catalogo/modelos-da-assinatura";
import { renovarComTravaDeBanco } from "@/lib/ai/credenciais/login-codex";
import { renovarPorRefreshToken } from "@/lib/ai/pontos/pkce-da-assinatura";
import { PROVEDOR_POR_ASSINATURA } from "@/lib/ai/pontos/provedores";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const SAFE_COLUMNS =
  "id, organization_id, provider, label, api_key_last4, validated_at, validation_error, models_available, is_active, created_by, created_at, updated_at";

export async function POST(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("admin", { requestId, resource: "ai_credentials" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user: authUser, org: activeOrg } = authz;

  const admin = createAdminClient();

  // For revalidate we ignore loadCredential's `validated_at` gate — we do
  // the raw read and direct decryption.
  const { data: row, error: fetchErr } = await admin
    .from("ai_provider_credentials")
    .select(
      "id, organization_id, provider, label, api_key_encrypted, api_key_iv, api_key_tag, is_active",
    )
    .eq("id", id)
    .maybeSingle();

  if (fetchErr) {
    return fail("internal_error", "Error querying credential.", 500, { requestId });
  }
  if (!row || row.organization_id !== activeOrg.orgId) {
    return fail("not_found", t("Credential not found."), 404, { requestId });
  }
  if (!row.is_active) {
    return fail("credential_inactive", t("Credential disabled."), 409, { requestId });
  }

  // THE SUBSCRIPTION LOGIN BRANCH (#1672, item 3): there's no KEY endpoint to
  // ping — the only proof this provider accepts is the refresh …
  if (row.provider === PROVEDOR_POR_ASSINATURA) {
    const renewed = await renovarComTravaDeBanco({
      admin,
      orgId: activeOrg.orgId,
      credentialId: id,
      userId: authUser.id,
      renovar: (current) => {
        if (!current.client_id) throw new Error("credencial_siwc_sem_client_id");
        return renovarPorRefreshToken({ refreshToken: current.refresh_token, clientId: current.client_id });
      },
    });
    if (renewed.ok) {
      // This branch returned the credential without touching `models_available`:
      try {
        await listarModelosDaAssinatura(activeOrg.orgId);
      } catch (error) {
        logger.warn("[ai.credentials] a conta voltou, mas a listagem de modelos falhou", {
          organizationId: activeOrg.orgId,
          motivo:
            error instanceof FalhaAoListarModelosDaAssinatura ? error.motivo : "desconhecido",
        });
      }
      // The login came back: the Central's single notice closes itself (#3371, slice 2).
      await fecharAvisoDaAssinatura(admin, activeOrg.orgId);
      const { data: safe } = await admin
        .from("ai_provider_credentials_safe")
        .select(SAFE_COLUMNS)
        .eq("id", id)
        .single();
      await audit({
        action: "ai.credential_revalidated",
        actorUserId: authUser.id,
        organizationId: activeOrg.orgId,
        resourceType: "ai_provider_credential",
        resourceId: id,
        requestId,
        metadata: { provider: row.provider, label: row.label, ok: true, error: null },
      });
      return ok(safe, { requestId });
    }
    if (renewed.motivo === "em_curso" || renewed.motivo === "modulo_desligado") {
      return fail(
        "revalidate_in_progress",
        t(
          "Another renewal of this account is in progress (or the feature is off). Wait a few seconds and try again.",
        ),
        409,
        { requestId },
      );
    }
    return fail(
      "revalidate_failed",
      t("OpenAI rejected the login renewal. Generate the link again and reconnect the account."),
      409,
      { requestId },
    );
  }

  // Direct read + decryption (without going through loadCredential's `validated_at`
  // gate — revalidate accepts credentials not yet validated).
  let apiKey: string;
  try {
    apiKey = decryptKey({
      ciphertext: byteaToBuffer(row.api_key_encrypted),
      iv: byteaToBuffer(row.api_key_iv),
      tag: byteaToBuffer(row.api_key_tag),
    });
  } catch (err) {
    logger.error("[ai.credentials] decifragem falhou durante a revalidação", {
      credentialId: id,
      erro: err instanceof Error ? err.name : typeof err,
    });
    return fail("decrypt_failed", t("Failed to decrypt credential."), 500, { requestId });
  }

  // The custom provider (#1642) validates by the address STORED in the row —
  // without it, revalidating would mark the working credential as invalid.
  const baseUrl =
    row.provider === "custom" ? await lerBaseUrlDaCredencial(admin, row.id) : undefined;
  const result = await validateProviderKey(row.provider, apiKey, baseUrl);
  const patch = result.ok
    ? {
        validated_at: new Date().toISOString(),
        validation_error: null,
        models_available: result.models,
      }
    : {
        validated_at: null,
        validation_error: result.error,
        // Don't keep the catalog from a previous validation: the credential
        // stopped being trustworthy and the old list would make the screen look ready.
        models_available: null,
      };

  const { data: updated, error: updErr } = await admin
    .from("ai_provider_credentials")
    .update(patch)
    .eq("id", id)
    .eq("organization_id", activeOrg.orgId)
    .select(SAFE_COLUMNS)
    .single();

  if (updErr || !updated) {
    return fail("internal_error", "Error updating credential.", 500, { requestId });
  }

  await audit({
    action: "ai.credential_revalidated",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "ai_provider_credential",
    resourceId: id,
    requestId,
    metadata: {
      provider: row.provider,
      label: row.label,
      ok: result.ok,
      error: result.ok ? null : result.error,
    },
  });

  return ok(updated, { requestId });
}
