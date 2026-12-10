"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit, isServiceRoleConfigured } from "@/lib/audit";
import { generateRecoveryCodes, hashRecoveryCode } from "@/lib/auth/recovery-codes";
import { sessionAal } from "@/lib/auth/server";
import { invalidateUser } from "@/lib/auth/short-lived-cache";

export type ConfirmMfaEnrollResult =
  | { ok: true; recovery_codes: string[] }
  | { ok: false; error: "invalid_code" | "challenge_failed" | "verify_failed"; message?: string }
  | { ok: false; error: "mfa_required" | "service_unavailable" | "recovery_codes_failed" };

/**
 * Confirms a TOTP enrollment by issuing a challenge + verifying the code, then
 * generates 10 single-use recovery codes (sha256-hashed, stored as bytea).
 */
export async function confirmMfaEnroll(
  code: string,
  factorId: string,
): Promise<ConfirmMfaEnrollResult> {
  const supabase = await createClient();
  const hdrs = await headers();
  const requestId = hdrs.get("x-request-id");
  const ip = clientIpFromHeaders(hdrs);
  const userAgent = hdrs.get("user-agent") ?? null;

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  if (!/^\d{6}$/.test(code)) {
    return { ok: false, error: "invalid_code" };
  }

  // Same rule as `enrollMfa`: with a verified factor, confirming another one (and
  // receiving recovery codes) requires proving the current factor in this session.
  const { data: factors, error: listErr } = await supabase.auth.mfa.listFactors();
  // Without the list, we cannot tell whether the account already has a factor:
  // reject instead of treating it as first-time enrollment.
  if (listErr) return { ok: false, error: "challenge_failed", message: listErr.message };
  const hasVerifiedFactor = factors?.all?.some(
    (f) => f.factor_type === "totp" && f.status === "verified",
  );
  if (hasVerifiedFactor && (await sessionAal()) !== "aal2") {
    return { ok: false, error: "mfa_required" };
  }

  // Only the service client can save codes (migration 0755). Without it,
  // reject BEFORE verifying the factor, or it would become active without codes.
  if (!isServiceRoleConfigured()) return { ok: false, error: "service_unavailable" };

  // Generate them before the challenge for the same reason: if hashing fails,
  // it fails before the factor becomes active.
  const codes = generateRecoveryCodes();
  const rows = codes.map((c) => ({ user_id: user.id, code_hash: hashRecoveryCode(c) }));

  const { data: challenge, error: challengeErr } = await supabase.auth.mfa.challenge({
    factorId,
  });
  if (challengeErr || !challenge) {
    // Same reason as `enrollMfa`: the failure reason stays on the server (#3161).
    // Never log the TOTP `code`, only the provider's error code and reason.
    logger.error("[mfa-confirmacao] o provedor recusou o desafio do fator", {
      factor_id: factorId,
      code: challengeErr?.code,
      error: challengeErr?.message,
    });
    return { ok: false, error: "challenge_failed", message: challengeErr?.message };
  }

  const { error: verifyErr } = await supabase.auth.mfa.verify({
    factorId,
    challengeId: challenge.id,
    code,
  });
  if (verifyErr) {
    // This is where the 6-digit code is rejected: the provider's reason is the
    // only clue that the phone clock, factor, or challenge window …
    logger.error("[mfa-confirmacao] o provedor recusou o código do fator", {
      factor_id: factorId,
      code: verifyErr.code,
      error: verifyErr.message,
    });
    return { ok: false, error: "verify_failed", message: verifyErr.message };
  }
  // The user's other sessions require proof now, not in 30 s.
  invalidateUser(user.id);

  // Replace the previous set: only the codes shown now are valid.
  const admin = createAdminClient();
  const { error: deleteError } = await admin.from("user_recovery_codes").delete().eq("user_id", user.id);
  const { error: insertErr } = deleteError
    ? { error: deleteError }
    : await admin.from("user_recovery_codes").insert(rows);
  if (insertErr) {
    // The factor is already verified. Confirming again saves the codes (the session
    // is now aal2); showing unsaved codes would be worse.
    logger.error("[mfa-confirmacao] não gravou os códigos de recuperação", {
      factor_id: factorId,
      error: insertErr.message,
    });
    return { ok: false, error: "recovery_codes_failed" };
  }

  await audit({
    action: "auth.mfa_enrolled",
    actorUserId: user.id,
    metadata: { recovery_codes_generated: codes.length },
    requestId,
    ip,
    userAgent,
  });

  return { ok: true, recovery_codes: codes };
}
