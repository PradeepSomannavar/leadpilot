"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { requireAdminWriteOrReject } from "@/lib/auth/escritaDeAdminOuRecusa";
import type { AdminWriteRejection } from "@/lib/auth/recusa-de-escrita-de-admin";
import { ensureTenantForUser } from "@/lib/auth/provision";
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { createAdminClient } from "@/lib/supabase/admin";

const inputSchema = z.object({
  requestId: z.string().uuid(),
  decision: z.enum(["approve", "reject"]),
});

export type DecideRegistrationResult =
  | { ok: true }
  | { ok: false; error: "invalid_input" | "not_found" | "account_unavailable" | "write_failed" }
  | AdminWriteRejection;

/**
 * The INSTALLATION admin approves or rejects a request for a new company
 * (`com_aprovacao` mode, migration 0383). Designed by @betoarts, PR #714.
 */
export async function decideRegistrationRequest(
  input: z.input<typeof inputSchema>,
): Promise<DecideRegistrationResult> {
  const writeAccess = await requireAdminWriteOrReject();
  if (!writeAccess.ok) return writeAccess;
  const { user } = writeAccess.ctx;

  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };

  const admin = createAdminClient();
  const { data: request, error } = await admin
    .from("registration_requests")
    .select("id, user_id, requested_organization_name")
    .eq("id", parsed.data.requestId)
    .eq("status", "pending")
    .maybeSingle();
  if (error || !request) return { ok: false, error: "not_found" };

  const shouldApprove = parsed.data.decision === "approve";
  let organizationId: string | null = null;

  if (shouldApprove) {
    const { data: account } = await admin.auth.admin.getUserById(request.user_id);
    // Without confirmation from the auth provider, the address is unverified —
    // approving would give a company to someone who entered another person's email. …
    if (!account.user || !account.user.email_confirmed_at) {
      return { ok: false, error: "account_unavailable" };
    }
    try {
      const provisioned = await ensureTenantForUser(
        {
          id: account.user.id,
          email: account.user.email,
          // Carry over the plan selected at sign-up (#2846): without it, the company
          // would start on the default, or the trigger would reject every approval if no default existed.
          user_metadata: {
            org_name: request.requested_organization_name,
            ...(typeof account.user.user_metadata?.cobranca_plan_id === "string"
              ? { cobranca_plan_id: account.user.user_metadata.cobranca_plan_id }
              : {}),
          },
        },
        { source: "signup" },
      );
      organizationId = provisioned.organizationId ?? null;
    } catch {
      return { ok: false, error: "write_failed" };
    }
  }

  // `.eq("status", "pending")` again: if two administrators decide the same
  // request at the same time, only the first writes.
  const { error: writeError } = await admin
    .from("registration_requests")
    .update({
      status: shouldApprove ? "approved" : "rejected",
      decided_by: user.id,
      decided_at: new Date().toISOString(),
    })
    .eq("id", request.id)
    .eq("status", "pending");
  if (writeError) return { ok: false, error: "write_failed" };

  const hdrs = await headers();
  await audit({
    action: shouldApprove ? "registration.approved" : "registration.rejected",
    actorUserId: user.id,
    organizationId,
    resourceType: "registration_request",
    resourceId: request.id,
    actingAsPlatformAdmin: true,
    requestId: hdrs.get("x-request-id"),
    ip: clientIpFromHeaders(hdrs),
    userAgent: hdrs.get("user-agent"),
  });

  revalidatePath("/admin/cadastro");
  return { ok: true };
}
