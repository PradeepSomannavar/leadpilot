"use server";

import { headers } from "next/headers";
import { z } from "zod";

import { invalidateGoogleCredential } from "@/lib/calendar/google/config";
import { CLIENT_SECRET_FORMAT } from "@/lib/calendar/google/oauth";
import { audit } from "@/lib/audit";
import { requireAdminWriteOrReject } from "@/lib/auth/escritaDeAdminOuRecusa";
import { operatorResponse } from "@/lib/errors/para-operador";
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptWebhookSecret } from "@/lib/webhooks/secrets";

export type UpdateGoogleOAuthResult =
  | { ok: true }
  | { ok: false; error: string; details?: unknown };

/** Registers this INSTALLATION'S Google OAuth app — without SSH or editing `.env`. */
const entradaSchema = z.object({
  // Actual Google client ID format. Validating here prevents someone who pasted
  // the wrong field from discovering it only through `redirect_uri_mismatch`, which points to …
  client_id: z.string().trim().min(10).max(300),
  /**
   * Intentionally OPTIONAL: lets the client ID be corrected without retyping
   * the secret, which the screen never shows again.
   */
  client_secret: z
    .string()
    .trim()
    .min(10)
    .max(300)
    .regex(CLIENT_SECRET_FORMAT, "client_secret_invalido")
    .optional(),
});

export type GoogleOAuthInput = z.infer<typeof entradaSchema>;

export async function updateGoogleOAuth(input: GoogleOAuthInput): Promise<UpdateGoogleOAuthResult> {
  const writeCheck = await requireAdminWriteOrReject();
  if (!writeCheck.ok) return writeCheck;
  const { user: authUser } = writeCheck.ctx;

  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) {
    // The secret format deserves its own message, not the generic `invalid_input`:
    const secretError = parsed.error.flatten().fieldErrors.client_secret;
    if (secretError?.includes("client_secret_invalido")) {
      return {
        ok: false,
        error:
          "The secret key has characters that never appear in a Google key (such as quotes, commas or spaces). Copy only the value that starts with GOCSPX-, with nothing pasted after it.",
      };
    }
    return { ok: false, error: "invalid_input", details: parsed.error.flatten() };
  }

  const admin = createAdminClient();
  const values: Record<string, unknown> = {
    client_id: parsed.data.client_id,
    updated_by: authUser.id,
  };

  if (parsed.data.client_secret) {
    const encrypted = await encryptWebhookSecret(admin, parsed.data.client_secret);
    if (!encrypted) {
      return {
        ok: false,
        error:
          "encryption unavailable in this installation (GUC app.nuvemshop_oauth_key missing) — the secret was not saved",
      };
    }
    values.client_secret_encrypted = encrypted;
  }

  const { error } = await admin
    .from("platform_google_oauth")
    // `upsert`, not `update`: the row does not exist on an installation that
    // has never configured Google, and an `update` would match zero rows but return SUCCESS
    // — the screen would say "saved" and nothing would be written. This is the failure mode
    // issue #144 measured on `organizations`; the defense is not to write the query that permits it.
    .upsert({ id: 1, ...values }, { onConflict: "id" });
  // #3747: the toast gets an operator-facing message; Postgres text (including
  // the constraint and relation names) stays in `logger.error`, inside the mapper.
  if (error) {
    return operatorResponse(error, {
      contexto: "[google.oauth] failed to save the installation credential",
    });
  }

  // In the SAME process that renders (a VPS has only one app process), so the
  // new credential is used on the next render without waiting for the 30s TTL.
  invalidateGoogleCredential();

  const requestHeaders = await headers();
  await audit({
    action: "platform_google_oauth.updated",
    actorUserId: authUser.id,
    // No `organizationId`: the installation credential belongs to no tenant,
    // and stamping the active organization would imply that …
    resourceType: "platform_google_oauth",
    // `null`, NOT `"1"`: `api_audit_log.resource_id` is `uuid`, and the singleton's
    // natural key would make the audit INSERT fail with 22P02.
    resourceId: null,
    requestId: requestHeaders.get("x-request-id") ?? undefined,
    ip: clientIpFromHeaders(requestHeaders) ?? undefined,
    userAgent: requestHeaders.get("user-agent") ?? undefined,
    actingAsPlatformAdmin: true,
    metadata: {
      // WHAT changed, never the value. Recording the client ID in a trail read
      // by platform operators is half the pair; never include the secret in metadata.
      campos: Object.keys(values).filter((k) => k !== "updated_by"),
      segredo_trocado: Boolean(parsed.data.client_secret),
    },
  });

  return { ok: true };
}
