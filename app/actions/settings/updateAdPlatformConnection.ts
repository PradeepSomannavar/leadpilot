"use server";

import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { supportWriteError } from "@/lib/impersonate/support";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, isMfaOutstanding, resolveActiveOrg } from "@/lib/auth/server";
import { canManageCompany } from "@/lib/auth/pode-administrar-empresa";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptWebhookSecret } from "@/lib/webhooks/secrets";

/** Connects the ad account to receive sales back — through the screen. */
export type UpdateAdPlatformConnectionResult =
  | { ok: true }
  | {
      ok: false;
      error:
        | "validation_failed"
        | "unauthenticated"
        | "forbidden_tenant"
        | "forbidden_role"
        | "mfa_required"
        | "cifra_indisponivel"
        | "erro_ao_gravar";
      details?: unknown;
    };

const entradaSchema = z.object({
  /**
   * Only `meta_ads`. `google_ads` stays OUT of the enum because its credential is not
   * pasted:
   */
  platform: z.literal("meta_ads"),
  dataset_id: z.string().trim().min(5).max(64).regex(/^\d+$/, "digits only"),
  /**
   * OPTIONAL: lets the dataset be corrected without retyping the token, which the screen never
   * shows back.
   */
  access_token: z.string().trim().min(20).max(1000).optional(),
  /** While filled in, events are sent as tests and do not count. */
  test_event_code: z.string().trim().max(64).nullable().optional(),
  enabled: z.boolean(),
});

export type AdPlatformConnectionInput = z.infer<typeof entradaSchema>;

export async function updateAdPlatformConnection(
  input: AdPlatformConnectionInput,
): Promise<UpdateAdPlatformConnectionResult> {
  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "validation_failed", details: parsed.error.flatten() };
  }

  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(authUser.support)) return { ok: false, error: "forbidden_role" };
  const activeOrg = await resolveActiveOrg(authUser);
  if (!activeOrg) return { ok: false, error: "forbidden_tenant" };
  if (!canManageCompany(authUser, activeOrg)) {
    return { ok: false, error: "forbidden_role" };
  }
  // After the role check, for the same reason as `updateMarcaDaOrganizacao.ts`: users
  // without the role learn the truth about it, not a second-factor challenge.
  if (await isMfaOutstanding()) return { ok: false, error: "mfa_required" };

  const admin = createAdminClient();

  const values: Record<string, unknown> = {
    organization_id: activeOrg.orgId,
    platform: parsed.data.platform,
    dataset_id: parsed.data.dataset_id,
    test_event_code: parsed.data.test_event_code?.trim() || null,
    enabled: parsed.data.enabled,
    updated_by: authUser.id,
  };

  if (parsed.data.access_token) {
    const encrypted = await encryptWebhookSecret(admin, parsed.data.access_token);
    if (!encrypted) return { ok: false, error: "cifra_indisponivel" };
    values.access_token_encrypted = encrypted;
  }

  // `upsert`, not `update`: the row does not exist for someone who never connected, and an
  // `update` would match zero rows while returning SUCCESS — the screen would say "saved" and nothing …
  const { error } = await admin
    .from("ad_platform_connections")
    .upsert(values, { onConflict: "organization_id,platform" });

  if (error) return { ok: false, error: "erro_ao_gravar", details: error.message };

  const hdrs = await headers();
  await audit({
    action: "ad_platform_connection.updated",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "ad_platform_connections",
    resourceId: null,
    requestId: hdrs.get("x-request-id") ?? undefined,
    ip: clientIpFromHeaders(hdrs) ?? undefined,
    userAgent: hdrs.get("user-agent") ?? undefined,
    metadata: {
      platform: parsed.data.platform,
      enabled: parsed.data.enabled,
      // WHAT changed, never the value. The dataset ID may appear (it is an identifier, not
      // a secret); the token never enters metadata.
      dataset_id: parsed.data.dataset_id,
      token_trocado: Boolean(parsed.data.access_token),
      em_teste: Boolean(parsed.data.test_event_code?.trim()),
    },
  });

  revalidatePath("/app/settings/conversoes");
  return { ok: true };
}
