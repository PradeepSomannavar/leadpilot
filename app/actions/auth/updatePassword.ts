"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { invalidateUser } from "@/lib/auth/short-lived-cache";
import { logger } from "@/lib/logger";
import { resetPasswordSchema, type ResetPasswordInput } from "@/lib/auth/schemas";
import { audit } from "@/lib/audit";
import { isMfaLockedByFailures, recordMfaFailure } from "@/lib/auth/rate-limit";
import { loadAuthUser } from "@/lib/auth/server";
import { permanentAccessError } from "@/lib/impersonate/support";

export type UpdatePasswordResult = {
  ok: false;
  error:
    | "validation_error"
    | "session_expired"
    | "same_password"
    | "password_too_long"
    | "update_failed"
    | "mfa_required"
    | "mfa_invalid"
    | "mfa_locked";
  details?: Record<string, unknown>;
};

/**
 * Sets the new password in the recovery session (established by the email link
 * through /auth/confirm).
 */
export async function updatePassword(
  input: ResetPasswordInput,
): Promise<UpdatePasswordResult> {
  const parsed = resetPasswordSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "validation_error",
      details: parsed.error.flatten().fieldErrors,
    };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "session_expired" };

  const hdrs = await headers();
  const requestId = hdrs.get("x-request-id");
  const ip = clientIpFromHeaders(hdrs);
  const userAgent = hdrs.get("user-agent") ?? null;

  // Account with MFA: the recovery session starts at AAL1, but GoTrue rejects
  // an AAL1 password change when a verified factor exists ("AAL2 session is …
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel === "aal1" && aal?.nextLevel === "aal2") {
    if (!parsed.data.mfa_code) return { ok: false, error: "mfa_required" };
    // Same per-user bucket as verifyMfa: both check the same code.
    if (await isMfaLockedByFailures(user.id)) return { ok: false, error: "mfa_locked" };
    const { data: factors } = await supabase.auth.mfa.listFactors();
    const totp = factors?.totp?.[0];
    if (!totp) return { ok: false, error: "update_failed" };
    const { data: challenge, error: chErr } = await supabase.auth.mfa.challenge({
      factorId: totp.id,
    });
    if (chErr || !challenge) return { ok: false, error: "mfa_invalid" };
    const { error: verifyErr } = await supabase.auth.mfa.verify({
      factorId: totp.id,
      challengeId: challenge.id,
      code: parsed.data.mfa_code,
    });
    if (verifyErr) {
      await recordMfaFailure(user.id);
      return { ok: false, error: "mfa_invalid" };
    }
  }

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });

  if (error) {
    if (/different from the old password/i.test(error.message)) {
      return { ok: false, error: "same_password" };
    }
    // bcrypt truncates at 72 bytes: the schema rejects the usual case, but the
    // GoTrue version may enforce a different limit.
    if (/cannot be longer than 72 characters/i.test(error.message)) {
      return { ok: false, error: "password_too_long" };
    }
    await audit({
      action: "auth.password_reset_failed",
      actorUserId: user.id,
      metadata: { reason: error.message },
      requestId,
      ip,
      userAgent,
    });
    return { ok: false, error: "update_failed" };
  }

  await clearTemporaryPassword(supabase, user.id, requestId);

  await audit({
    action: "auth.password_reset_completed",
    actorUserId: user.id,
    metadata: {},
    requestId,
    ip,
    userAgent,
  });

  await supabase.auth.signOut();
  redirect("/login?reset=success");
}

/**
 * The user just chose their own password, so the temporary password
 * (#3876) is no longer valid:
 */
async function clearTemporaryPassword(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  requestId: string | null,
): Promise<void> {
  // The flag lives on the membership, which support sessions cannot write
  // (`permanentAccessError` is the shared rule). Support sessions have no flagged membership.
  if (permanentAccessError((await loadAuthUser())?.support)) return;
  const { data: flagged, error: leErr } = await supabase
    .from("user_organizations")
    .select("organization_id")
    .eq("user_id", userId)
    .eq("senha_provisoria", true);
  const orgs = (flagged ?? []).map((v) => v.organization_id as string);
  if (leErr || orgs.length === 0) {
    if (leErr) {
      logger.error("recuperação: marca da senha provisória não pôde ser lida", {
        user_id: userId,
        request_id: requestId,
        code: leErr.code,
      });
    }
    return;
  }
  const { error } = await createAdminClient()
    .from("user_organizations")
    .update({ senha_provisoria: false })
    .in("organization_id", orgs)
    .eq("user_id", userId)
    .eq("senha_provisoria", true);
  if (error) {
    logger.error("recuperação: senha trocada, mas a marca da senha provisória não caiu", {
      user_id: userId,
      request_id: requestId,
      code: error.code,
    });
    return;
  }
  invalidateUser(userId);
}
