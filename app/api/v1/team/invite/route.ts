import type { EmailDeliveryError } from "@/lib/email/roteador";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { issueInvite } from "@/lib/auth/issue-invite";
import { emitirConvite } from "@/lib/team/convites";
import { isServiceRoleConfigured } from "@/lib/audit";
import { lerLimiteDoPlano, mensagemDoLimite } from "@/lib/cobranca/limites";
import { logger } from "@/lib/logger";
/** POST /api/v1/team/invite — bulk-invite up to 20 emails. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { ApiError } from "@/lib/api/types";

import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { inviteMemberSchema, validateRequest } from "@/lib/schemas";

export const dynamic = "force-dynamic";

interface SentItem {
  email: string;
  invite_id: string;
  expires_at: string;
  email_dispatched: boolean;
  /** Why it did not go out, when it did not. Vocabulary from `lib/email/roteador.ts`. */
  email_error?: EmailDeliveryError;
  accept_url: string;
}
interface FailedItem {
  email: string;
  reason: string;
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "team" });
  if (!authz.ok) return authz.response;
  const { user: authUser, org: activeOrg } = authz;

  let input;
  try {
    input = await validateRequest(inviteMemberSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }

  const sent: SentItem[] = [];
  const failed: FailedItem[] = [];

  const admin = isServiceRoleConfigured() ? createAdminClient() : null;
  const inviterName = authUser.full_name ?? authUser.email ?? "A colleague";
  // Emails with ACTIVE membership in the org — to skip re-inviting whoever is already a member.
  // The `auth` schema is NOT reachable through PostgREST ("Invalid schema: error
  const memberEmails = new Set<string>();
  if (admin) {
    const { data: members } = await admin
      .from("user_organizations")
      .select("user_id, provisional_until_handover")
      .eq("organization_id", activeOrg.orgId)
      .is("revoked_at", null);

    // Plan full: REFUSES before the email (billing spec §5, D-10; owner's decision of
    // 30/09), with the way out in the sentence.
    const activeMembers = (members ?? []).filter((m) => !m.provisional_until_handover).length;
    let planLimit: number | null = null;
    try {
      planLimit = await lerLimiteDoPlano(admin, activeOrg.orgId, "assentos");
    } catch (err) {
      logger.warn("team.invite: limite do plano não pôde ser lido — o convite segue", {
        organization_id: activeOrg.orgId,
        request_id: requestId,
        causa: err instanceof Error ? err.message : String(err),
      });
    }
    if (planLimit !== null && activeMembers >= planLimit) {
      return fail("plan_limit_reached", mensagemDoLimite("assentos", planLimit, authUser.idioma), 409, {
        requestId,
        details: { recurso: "assentos", limite: planLimit },
      });
    }

    for (const m of members ?? []) {
      const { data: u } = await admin.auth.admin.getUserById(m.user_id as string);
      const memberEmail = u?.user?.email?.trim().toLowerCase();
      if (memberEmail) memberEmails.add(memberEmail);
    }
  }

  for (const inv of input.invitations) {
    const email = inv.email.trim().toLowerCase();

    // already an active member → skip (does not resend the invite)
    if (memberEmails.has(email)) {
      failed.push({ email, reason: "already_member" });
      continue;
    }

    if (admin) {
      const { convite: invite, accept_url, email_dispatched, email_error } = await emitirConvite(admin, {
        email,
        role: inv.role,
        interfaceSettings: inv.interface_settings,
        organizationId: activeOrg.orgId,
        orgName: activeOrg.name,
        inviterId: authUser.id,
        inviterName,
        requestId,
      });
      sent.push({
        email,
        invite_id: invite.id,
        expires_at: invite.expires_at,
        email_dispatched,
        email_error,
        accept_url,
      });
    } else {
      sent.push(
        await issueInvite({
          email,
          role: inv.role,
          interfaceSettings: inv.interface_settings,
          organizationId: activeOrg.orgId,
          orgName: activeOrg.name,
          inviterId: authUser.id,
          inviterName,
          requestId,
        }),
      );
    }
  }

  return ok({ sent, failed }, { status: 201, requestId });
}
