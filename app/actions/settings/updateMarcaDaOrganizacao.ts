"use server";

import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { supportWriteError } from "@/lib/impersonate/support";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { loadAuthUser, isMfaOutstanding, resolveActiveOrg } from "@/lib/auth/server";
import { canManageCompany } from "@/lib/auth/pode-administrar-empresa";
import { normalizeHex } from "@/lib/branding/rampa";
import {
  organizationBrandingSchema,
  type OrganizationBrandingInput,
} from "@/lib/schemas/settings";
import { createAdminClient } from "@/lib/supabase/admin";

export type UpdateOrganizationBrandingResult =
  | { ok: true }
  | {
      ok: false;
      error:
        | "validation_failed"
        | "unauthenticated"
        | "forbidden_tenant"
        | "forbidden_role"
        | "mfa_required"
        | "nao_gravou"
        | "db_error";
      details?: unknown;
    };

/** Changes the name and color the ORGANIZATION displays in the product. */
export async function updateOrganizationBranding(
  input: OrganizationBrandingInput,
): Promise<UpdateOrganizationBrandingResult> {
  const parsed = organizationBrandingSchema.safeParse(input);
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
  // AFTER the role check, intentionally: users without the role receive
  // `forbidden_role`, the truthful response.
  if (await isMfaOutstanding()) {
    return { ok: false, error: "mfa_required" };
  }

  const hdrs = await headers();
  const requestId = hdrs.get("x-request-id");
  const ip = clientIpFromHeaders(hdrs);
  const userAgent = hdrs.get("user-agent") ?? null;

  // Empty fields mean "revert to the installation value"; the function interprets
  // `null` as deleting the `branding` key — writing `{}` would leave a …
  const clearing =
    parsed.data.app_name === null &&
    parsed.data.accent_hex === null &&
    parsed.data.accent_dark_hex === null &&
    parsed.data.email_from_name === null &&
    parsed.data.email_reply_to === null;
  const branding = clearing
    ? null
    : {
        app_name: parsed.data.app_name,
        // Normalize because the function validates with `^#[0-9a-f]{6}$`:
        accent_hex:
          parsed.data.accent_hex === null ? null : normalizeHex(parsed.data.accent_hex),
        // The paired color (#2482): same normalization, same SQL function regex.
        accent_dark_hex:
          parsed.data.accent_dark_hex === null
            ? null
            : normalizeHex(parsed.data.accent_dark_hex),
        // The automation sender (#3287, slice 1). Free text: the SQL function
        // does not validate these (only `accent_hex`), so shape validation came from …
        email_from_name: parsed.data.email_from_name,
        email_reply_to: parsed.data.email_reply_to,
        updated_by: authUser.id,
        updated_at: new Date().toISOString(),
      };

  // RAW HEX, not an envelope. `camadaDaOrganizacao` builds the versioned envelope
  // (lib/branding/resolve.ts), just as `camadaDaInstalacao` does with …
  const { data, error } = await createAdminClient().rpc(
    "fn_definir_marca_da_organizacao",
    { p_org: activeOrg.orgId, p_actor: authUser.id, p_marca: branding },
  );

  if (error) {
    // The two codes intentionally raised by the function. `42501` means role —
    // reaching here means the membership snapshot from the gate above was …
    if (error.code === "42501") return { ok: false, error: "forbidden_role" };
    if (error.code === "22023") {
      return { ok: false, error: "validation_failed", details: error.message };
    }
    return { ok: false, error: "db_error", details: error.message };
  }

  // ISSUE #144 GATE on the hot path. `data` is the UPDATE's `row_count`:
  if (data !== 1) return { ok: false, error: "nao_gravou" };

  await audit({
    action: "org.branding_updated",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "organization",
    // The ORGANIZATION UUID, not `null`. The `null` used here by `updateBranding.ts`
    // exists because that singleton has ID `1` in a `uuid` column …
    resourceId: activeOrg.orgId,
    requestId,
    ip,
    userAgent,
    metadata: {
      // SHAPE, never IDENTITY: no hex value or company name enters the audit trail.
      fields_changed: Object.keys(parsed.data),
      accent_definido: parsed.data.accent_hex !== null,
      nome_definido: parsed.data.app_name !== null,
      // Shape, never identity: the reply address does NOT enter the audit trail —
      // only the fact that the organization configured a sender (#3287).
      remetente_da_automacao_definido:
        parsed.data.email_from_name !== null || parsed.data.email_reply_to !== null,
    },
  });

  // `/app` as a LAYOUT, not the screen page. The branding CSS block and menu name
  // are emitted by the `/app` layout:
  revalidatePath("/app", "layout");
  return { ok: true };
}
