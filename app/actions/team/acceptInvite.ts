"use server";
/** Server Action: accept a team invite token. */
import { permanentAccessError, readSupportContext } from "@/lib/impersonate/support";
import { redirect } from "next/navigation";

import { applyInvitation } from "@/lib/auth/apply-invitation";
import { verifyInviteToken } from "@/lib/auth/invite-token";
import { createClient } from "@/lib/supabase/server";

export type AcceptInviteResult =
  | { ok: true }
  | {
      ok: false;
      error:
        | "invalid_or_expired"
        | "email_mismatch"
        | "not_authenticated"
        | "internal_error"
        | "limite_do_plano";
      message?: string;
      expectedEmail?: string;
    };

export async function acceptInviteAction(token: string): Promise<AcceptInviteResult> {
  const payload = verifyInviteToken(token);
  if (!payload) return { ok: false, error: "invalid_or_expired" };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "not_authenticated" };

  if (permanentAccessError(await readSupportContext(supabase)))
    return {
      ok: false,
      error: "internal_error",
      message: "Leave the support session before accepting the invite.",
    };
  const userEmail = (user.email ?? "").trim().toLowerCase();
  const inviteEmail = payload.email.trim().toLowerCase();
  if (userEmail !== inviteEmail) {
    return { ok: false, error: "email_mismatch", expectedEmail: payload.email };
  }

  // Organization, role, and inviter come EXCLUSIVELY from the signed token; the user comes from the JWT.
  const result = await applyInvitation({ userId: user.id, payload });
  if (!result.ok) return { ok: false, error: result.motivo };

  redirect("/app");
}
