"use server";

/** Server Action: bulk-invite teammates from the onboarding wizard. */
import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { z } from "zod";

import { audit, isServiceRoleConfigured } from "@/lib/audit";
import { issueInvite } from "@/lib/auth/issue-invite";
import { inviteOnboardingSchema } from "@/lib/schemas/onboarding";
import { createAdminClient } from "@/lib/supabase/admin";
import { issueInvitation } from "@/lib/team/invitations";
import { requireOnboardingCtx, patchOnboardingState, OnboardingError } from "./_shared";

type HumanRole = "viewer" | "agent" | "manager" | "admin";

export type SendInvitesResult =
  | {
      ok: true;
      sent: number;
      failed: number;
      /** Invitations whose email was NOT sent (e.g., no transport configured) — the
       * acceptance link is returned so the admin can send it manually. */
      undelivered?: { email: string; accept_url: string }[];
    }
  | { ok: false; error: "auth_required" | "no_active_org" | "invalid_input"; details?: unknown };

interface InvitePayload {
  // An invitation is for a PERSON: only human roles. `ai_operator` is excluded
  // on purpose — it is an agent token role, and nobody gets it by email.
  invitations: { email: string; role: HumanRole }[];
  skip?: boolean;
}

export async function sendOnboardingInvites(payload: InvitePayload): Promise<SendInvitesResult> {
  let ctx;
  try {
    ctx = await requireOnboardingCtx();
  } catch (err) {
    if (err instanceof OnboardingError) return { ok: false, error: err.code as never };
    throw err;
  }

  if (payload.skip) {
    await patchOnboardingState(ctx.orgId, { team: { invites_sent: 0, skipped: true } });
    await audit({
      action: "onboarding.team_invited",
      actorUserId: ctx.userId,
      organizationId: ctx.orgId,
      metadata: { skipped: true, count: 0 },
    });
    redirect("/onboarding");
  }

  let input;
  try {
    input = inviteOnboardingSchema.parse(payload);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return { ok: false, error: "invalid_input", details: err.flatten() };
    }
    throw err;
  }

  const requestId = randomUUID();
  const inviterName = ctx.fullName ?? ctx.email ?? "A colleague";
  // Same fallback as the canonical route: without the service role there is
  // nowhere to save the row, so issue a token-only invitation instead of throwing.
  const admin = isServiceRoleConfigured() ? createAdminClient() : null;

  let sent = 0;
  let failed = 0;
  const undelivered: { email: string; accept_url: string }[] = [];
  for (const inv of input.invitations) {
    const email = inv.email.trim().toLowerCase();
    // `emitirConvite` audits `member.invited` (with `request_id`) and saves the
    // row; there is deliberately no second audit per invitation here.
    const issued = admin
      ? await issueInvitation(admin, {
          organizationId: ctx.orgId,
          orgName: ctx.orgName,
          email,
          role: inv.role,
          inviterId: ctx.userId,
          inviterName,
          requestId,
        })
      : await issueInvite({
          email,
          role: inv.role,
          organizationId: ctx.orgId,
          orgName: ctx.orgName,
          inviterId: ctx.userId,
          inviterName,
          requestId,
        });

    if (issued.email_dispatched) sent += 1;
    else {
      failed += 1;
      undelivered.push({ email, accept_url: issued.accept_url });
    }
  }

  await patchOnboardingState(ctx.orgId, {
    team: { invites_sent: sent + failed, skipped: false },
  });
  await audit({
    action: "onboarding.team_invited",
    actorUserId: ctx.userId,
    organizationId: ctx.orgId,
    metadata: { count: sent + failed, sent, failed },
  });

  // Email failed (e.g., a VPS without SMTP or Resend): do NOT silently redirect.
  // Return the acceptance links so the admin can send them manually (same contract as …
  if (failed > 0) {
    return { ok: true, sent, failed, undelivered };
  }

  redirect("/onboarding");
}
