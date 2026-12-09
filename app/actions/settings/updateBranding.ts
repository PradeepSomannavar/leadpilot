"use server";

import { headers } from "next/headers";

import { audit } from "@/lib/audit";
import { requireAdminWriteOrReject } from "@/lib/auth/escritaDeAdminOuRecusa";
import { invalidateInstallationBranding } from "@/lib/branding/instalacao";
import { normalizeHex } from "@/lib/branding/rampa";
import { operatorResponse } from "@/lib/errors/para-operador";
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { platformBrandingSchema, type PlatformBrandingInput } from "@/lib/schemas/settings";
import { createAdminClient } from "@/lib/supabase/admin";

export type UpdateBrandingResult =
  | { ok: true }
  | { ok: false; error: string; details?: unknown };

/**
 * Changes the INSTALLATION branding — name, logo, color, and badge — without SSH or
 * restarting the stack.
 */
export async function updateBranding(
  input: PlatformBrandingInput,
): Promise<UpdateBrandingResult> {
  const parsed = platformBrandingSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "validation_failed", details: parsed.error.flatten() };
  }

  const writeCheck = await requireAdminWriteOrReject();
  if (!writeCheck.ok) return writeCheck;
  const { user: authUser } = writeCheck.ctx;

  const hdrs = await headers();
  const requestId = hdrs.get("x-request-id");
  const ip = clientIpFromHeaders(hdrs);
  const userAgent = hdrs.get("user-agent") ?? null;

  const values = {
    app_name: parsed.data.app_name,
    logo_url: parsed.data.logo_url,
    // Normalize because the database CHECK is `^#[0-9a-f]{6}$`: `#FFF` and `#FFFFFF`
    // pass Zod (the domain validator accepts both forms) and only one of them …
    accent_hex: parsed.data.accent_hex === null ? null : normalizeHex(parsed.data.accent_hex),
    // Same normalization and SAME CHECK as the sister field (#2482): `#FFF` passes the
    // domain but not the database, and normalizing here is what makes "changed?" …
    accent_dark_hex:
      parsed.data.accent_dark_hex === null ? null : normalizeHex(parsed.data.accent_dark_hex),
    show_powered_by: parsed.data.show_powered_by,
    // The row becomes HUMAN. This stops the `.env` seeding from
    // overwriting the choice on the next render — including when the choice was …
    seeded_from_env: false,
    updated_by: authUser.id,
    // A new configuration clears the previous alarm. If the color saved now
    // is also rejected, `EstiloDaMarca` re-arms on the first render — which …
    fallback_at: null,
    fallback_reason: null,
  };

  const { error } = await createAdminClient()
    .from("platform_branding")
    // `upsert`, not `update`: on an installation whose `.env` has no branding, the
    // row does not exist yet (seeding only runs when there is something to promote), and
    // an `update` would match zero rows while returning success — the screen would say "saved"
    // and nothing would be written. This is the same failure mode issue #144 measured on
    // `organizations`, and the only defense is not writing the query that allows it.
    .upsert({ id: 1, ...values }, { onConflict: "id" });
  // #3747: `platform_branding_accent_hex` and `_accent_dark_hex` have their own message
  // in the mapper (the color must be hexadecimal); the raw text stays in the log.
  if (error) {
    return operatorResponse(error, {
      contexto: "[marca] failed to save the installation branding",
    });
  }

  // In the SAME process that renders (on a VPS there is only one app process), so the
  // change appears on the next render without waiting for the TTL.
  invalidateInstallationBranding();

  await audit({
    action: "platform_branding.updated",
    actorUserId: authUser.id,
    // No `organizationId`: installation branding belongs to no tenant.
    resourceType: "platform_branding",
    // `null`, NOT `"1"`. `api_audit_log.resource_id` is `uuid`: the singleton's natural
    // key would make the audit INSERT fail with 22P02 — and since audit is …
    resourceId: null,
    requestId,
    ip,
    userAgent,
    actingAsPlatformAdmin: true,
    metadata: {
      // Which fields were DECLARED, never the values. The branding hex is
      // identity, and the audit is read by whoever operates the platform — same …
      fields_changed: Object.keys(parsed.data),
      accent_definido: parsed.data.accent_hex !== null,
      logo_definido: parsed.data.logo_url !== null,
    },
  });

  return { ok: true };
}
