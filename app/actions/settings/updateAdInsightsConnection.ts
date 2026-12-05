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

/** Connects the ad account to READ metrics — through the screen. */
export type UpdateAdInsightsConnectionResult =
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
   * Only `meta_ads` today. `google_ads` stays OUT of the enum for the same reason as
   * 0204:
   */
  platform: z.literal("meta_ads"),
  /**
   * OPTIONAL: lets the default account change without retyping the token, which the screen
   * never shows back.
   */
  access_token: z.string().trim().min(20).max(1000).optional(),
  default_account_id: z
    .string()
    .trim()
    .regex(/^act_\d+$/, "conta no formato act_<id>")
    .nullable()
    .optional(),
});

export type AdInsightsConnectionInput = z.infer<typeof entradaSchema>;

export async function updateAdInsightsConnection(
  input: AdInsightsConnectionInput,
): Promise<UpdateAdInsightsConnectionResult> {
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
  // After the role check, for the same reason as `updateAdPlatformConnection.ts`: users
  // without the role learn the truth about it, not a second-factor challenge.
  if (await isMfaOutstanding()) return { ok: false, error: "mfa_required" };

  const admin = createAdminClient();

  const { data: existing, error: readError } = await admin
    .from("ad_insights_connections")
    .select("id")
    .eq("organization_id", activeOrg.orgId)
    .eq("platform", parsed.data.platform)
    .maybeSingle();

  if (readError) {
    return { ok: false, error: "erro_ao_gravar", details: readError.message };
  }

  // The first connection WITHOUT a token is `validation_failed`, not `erro_ao_gravar`:
  if (!existing && !parsed.data.access_token) {
    return {
      ok: false,
      error: "validation_failed",
      details: { access_token: ["required on the first connection"] },
    };
  }

  const values: Record<string, unknown> = {
    organization_id: activeOrg.orgId,
    platform: parsed.data.platform,
    updated_by: authUser.id,
  };

  // `undefined` = leave untouched; `null` = clear the default account choice. These
  // are different requests and the schema distinguishes them (`.nullable().optional()`).
  if (parsed.data.default_account_id !== undefined) {
    values.default_account_id = parsed.data.default_account_id;
  }

  if (parsed.data.access_token) {
    const encrypted = await encryptWebhookSecret(admin, parsed.data.access_token);
    if (!encrypted) return { ok: false, error: "cifra_indisponivel" };
    values.access_token_encrypted = encrypted;
  }

  // `upsert`, not `update`: the row does not exist for someone who never connected, and an
  // `update` would match zero rows while returning SUCCESS — the screen would say "saved" and …
  const { error } = await admin
    .from("ad_insights_connections")
    .upsert(values, { onConflict: "organization_id,platform" });

  if (error) return { ok: false, error: "erro_ao_gravar", details: error.message };

  const hdrs = await headers();
  await audit({
    action: "ad_insights_connection.updated",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "ad_insights_connections",
    resourceId: null,
    requestId: hdrs.get("x-request-id") ?? undefined,
    ip: clientIpFromHeaders(hdrs) ?? undefined,
    userAgent: hdrs.get("user-agent") ?? undefined,
    metadata: {
      platform: parsed.data.platform,
      // WHAT changed, never the value. The account ID may appear (it is an identifier,
      // not a secret); the token never enters metadata.
      default_account_id: parsed.data.default_account_id ?? null,
      token_trocado: Boolean(parsed.data.access_token),
      primeira_conexao: !existing,
    },
  });

  revalidatePath("/app/settings/meta-ads");
  revalidatePath("/app/ads/meta");
  return { ok: true };
}

/** Disconnect — delete the row. */
export async function disconnectAdInsights(): Promise<UpdateAdInsightsConnectionResult> {
  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(authUser.support)) return { ok: false, error: "forbidden_role" };
  const activeOrg = await resolveActiveOrg(authUser);
  if (!activeOrg) return { ok: false, error: "forbidden_tenant" };
  if (!canManageCompany(authUser, activeOrg)) {
    return { ok: false, error: "forbidden_role" };
  }
  if (await isMfaOutstanding()) return { ok: false, error: "mfa_required" };

  const admin = createAdminClient();
  const { error } = await admin
    .from("ad_insights_connections")
    .delete()
    .eq("organization_id", activeOrg.orgId)
    .eq("platform", "meta_ads");

  if (error) return { ok: false, error: "erro_ao_gravar", details: error.message };

  const hdrs = await headers();
  await audit({
    action: "ad_insights_connection.deleted",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "ad_insights_connections",
    resourceId: null,
    requestId: hdrs.get("x-request-id") ?? undefined,
    ip: clientIpFromHeaders(hdrs) ?? undefined,
    userAgent: hdrs.get("user-agent") ?? undefined,
    metadata: { platform: "meta_ads" },
  });

  revalidatePath("/app/settings/meta-ads");
  revalidatePath("/app/ads/meta");
  return { ok: true };
}
