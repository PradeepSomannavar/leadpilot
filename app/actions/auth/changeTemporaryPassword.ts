"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resetPasswordSchema, type ResetPasswordInput } from "@/lib/auth/schemas";
import { invalidateUser } from "@/lib/auth/short-lived-cache";
import { loadAuthUser } from "@/lib/auth/server";
import { permanentAccessError } from "@/lib/impersonate/support";
import { organizationsWithTemporaryPassword } from "@/lib/auth/temporary-password";
import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";

export type ChangeTemporaryPasswordResult = {
  ok: false;
  error: "validation_error" | "session_expired" | "not_required" | "same_password" | "update_failed";
  details?: Record<string, unknown>;
};

/** The MANDATORY password change on first access (#3876). */
export async function changeTemporaryPassword(
  input: ResetPasswordInput,
): Promise<ChangeTemporaryPasswordResult> {
  const parsed = resetPasswordSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "validation_error",
      details: parsed.error.flatten().fieldErrors,
    };
  }

  // Use `loadAuthUser` rather than calling `supabase.auth.getUser()` directly:
  // it resolves the membership flag using the SAME read as the guard.
  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "session_expired" };
  // Support sessions cannot write memberships (`permanentAccessError` is the
  // shared rule); support users have no temporary password in this organization.
  if (permanentAccessError(user.support)) return { ok: false, error: "not_required" };

  const orgs = organizationsWithTemporaryPassword(user);
  // Already changed (double click or stale tab): not an error, and do not
  // write the password again — a second write with the same value would fail in GoTrue.
  if (orgs.length === 0) return { ok: false, error: "not_required" };

  const hdrs = await headers();
  const requestId = hdrs.get("x-request-id");
  const ip = clientIpFromHeaders(hdrs);
  const userAgent = hdrs.get("user-agent") ?? null;

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });

  if (error) {
    if (/different from the old password/i.test(error.message)) {
      return { ok: false, error: "same_password" };
    }
    await audit({
      action: "auth.password_change_failed",
      actorUserId: user.id,
      metadata: { reason: error.code ?? "update_failed" },
      requestId,
      ip,
      userAgent,
    });
    return { ok: false, error: "update_failed" };
  }

  // The service role writes this because ordinary users have no write path for
  // the column (see the header of `lib/auth/temporary-password.ts`).
  const admin = createAdminClient();
  const { error: clearError } = await admin
    .from("user_organizations")
    .update({ senha_provisoria: false })
    .in("organization_id", orgs)
    .eq("user_id", user.id)
    .eq("senha_provisoria", true);

  if (clearError) {
    // The new password is ALREADY valid. Leaving the flag set traps the user in a loop
    // (login → change → same password rejected), so report the failure and …
    logger.error("trocar-senha: senha trocada, mas a marca do primeiro acesso não caiu", {
      user_id: user.id,
      request_id: requestId,
      code: clearError.code,
    });
    return { ok: false, error: "update_failed" };
  }

  await audit({
    action: "auth.password_change_completed",
    actorUserId: user.id,
    // The event deliberately omits an organization: the change unlocks ALL of
    // the user's provisional memberships, and picking one would tell only part of the story.
    metadata: { organizacoes: orgs },
    requestId,
    ip,
    userAgent,
  });

  // The snapshot lasts 30 s; without this, the user returns to the password
  // change screen on the next navigation.
  invalidateUser(user.id);

  redirect("/app");
}
