"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";

import { operatorResponse } from "@/lib/errors/para-operador";
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { createClient } from "@/lib/supabase/server";
import { audit } from "@/lib/audit";
import {
  profileSchema,
  NO_LANGUAGE_PREFERENCE,
  type ProfileInput,
} from "@/lib/schemas/settings";
import { invalidateUser } from "@/lib/auth/short-lived-cache";
import { resolveActiveOrg, loadAuthUser } from "@/lib/auth/server";

export type UpdateProfileResult =
  | { ok: true }
  | { ok: false; error: string; details?: unknown };

export async function updateProfile(input: ProfileInput): Promise<UpdateProfileResult> {
  const parsed = profileSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "validation_failed", details: parsed.error.flatten() };
  }

  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, error: "unauthenticated" };

  const supabase = await createClient();
  const hdrs = await headers();
  const requestId = hdrs.get("x-request-id");
  const ip = clientIpFromHeaders(hdrs);
  const userAgent = hdrs.get("user-agent") ?? null;

  const { error } = await supabase.auth.updateUser({
    data: {
      full_name: parsed.data.full_name ?? null,
      // `null` makes the lookup fall back to the organization: the language resolver
      // reads the preference first and only falls back to the company if it is absent.
      locale: parsed.data.locale === NO_LANGUAGE_PREFERENCE ? null : parsed.data.locale,
      timezone: parsed.data.timezone,
      avatar_url: parsed.data.avatar_url ?? null,
    },
  });
  // #3696: `getUser` is briefly cached; another session for the same user would read stale metadata.
  invalidateUser(authUser.id);
  if (error) {
    // #3747: `auth.updateUser` returns an error WITHOUT `code` — the mapper detects an
    // expired session from the text and uses a generic message otherwise. The raw error goes to the log.
    return operatorResponse(error, {
      contexto: "[perfil] failed to save the user's details",
      idioma: authUser.idioma,
    });
  }

  const activeOrg = await resolveActiveOrg(authUser);

  await audit({
    action: "profile.updated",
    actorUserId: authUser.id,
    organizationId: activeOrg?.orgId ?? null,
    resourceType: "user",
    resourceId: authUser.id,
    requestId,
    ip,
    userAgent,
    metadata: {
      locale: parsed.data.locale,
      timezone: parsed.data.timezone,
    },
  });

  // Best-effort emit (event_log is org-scoped; skip if no org).
  if (activeOrg && authUser.support?.access_mode !== "support_readonly") {
    await supabase
      .rpc("emit_event", {
        p_event_type: "user.profile_updated",
        p_entity_kind: "user",
        p_entity_id: authUser.id,
        p_payload: { user_id: authUser.id },
        p_metadata: { request_id: requestId },
        p_organization_id: activeOrg.orgId,
      })
      .then(({ error: e }) => {
        if (e) console.error("[updateProfile] emit_event failed", e.message);
      });
  }

  revalidatePath("/app/settings/profile");
  return { ok: true };
}
