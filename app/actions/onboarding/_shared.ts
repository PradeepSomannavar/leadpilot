/**
 * Shared helpers for onboarding Server Actions: resolve auth + active org +
 * admin client (we use service-role here because we do narrow targeted …
 */
import { invalidateOrganization } from "@/lib/auth/short-lived-cache";
import { permanentAccessError, supportWriteError } from "@/lib/impersonate/support";
import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isOperating } from "@/lib/organization/operante";
import { redirect } from "next/navigation";
import type { OnboardingState } from "@/lib/schemas/onboarding";

export class OnboardingError extends Error {
  constructor(
    public readonly code:
      | "auth_required"
      | "no_active_org"
      | "forbidden"
      | "not_found"
      | "db_error"
      | "org_ja_configurada",
    message: string,
  ) {
    super(message);
    this.name = "OnboardingError";
  }
}

export interface OnboardingCtx {
  userId: string;
  orgId: string;
  orgName: string;
  role: string;
  fullName: string | null;
  email: string;
}

export async function requireOnboardingCtx(tabOrgId?: string): Promise<OnboardingCtx> {
  const user = await loadAuthUser();
  if (!user) throw new OnboardingError("auth_required", "Auth required.");
  if (supportWriteError(user.support)) throw new OnboardingError("forbidden", "Read-only or closed follow-up.");
  // `sendOnboardingInvites` issues invitations through the service client, and the
  // permanent access block cannot depend on a route path, which a Server Action …
  const permanentAccessDenial = permanentAccessError(user.support);
  if (permanentAccessDenial) throw new OnboardingError("forbidden", permanentAccessDenial);

  // The welcome tab was opened for ONE organization. Switching the active organization
  // in another tab (the `active_org` cookie) must NOT redirect this submission …
  if (tabOrgId) {
    const member = user.organizations.find((o) => o.organization_id === tabOrgId);
    if (member) {
      // Same rule as `resolveActiveOrg`: no writes to a non-operational organization.
      // This path does not call that function, so it repeats the check.
      if (!isOperating(member.org_status)) redirect("/account-suspended");
      return {
        userId: user.id,
        orgId: member.organization_id,
        orgName: member.organization_name,
        role: member.role,
        fullName: user.full_name,
        email: user.email,
      };
    }
    // Support sessions have no membership and would land here, but the onboarding
    // layout already redirects them (`app/onboarding/layout.tsx` …
    throw new OnboardingError("forbidden", "The organization in this tab is no longer among your memberships.");
  }

  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) throw new OnboardingError("no_active_org", "No active organization.");
  return {
    userId: user.id,
    orgId: activeOrg.orgId,
    orgName: activeOrg.name,
    role: activeOrg.role,
    fullName: user.full_name,
    email: user.email,
  };
}

export async function loadOnboardingState(orgId: string): Promise<{
  state: OnboardingState;
  onboardedAt: string | null;
}> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("organizations")
    .select("onboarding_state, onboarded_at")
    .eq("id", orgId)
    .maybeSingle();
  if (error) throw new OnboardingError("db_error", error.message);
  if (!data) throw new OnboardingError("not_found", "Organization not found.");
  return {
    state: (data.onboarding_state as OnboardingState | null) ?? {},
    onboardedAt: (data.onboarded_at as string | null) ?? null,
  };
}

export async function patchOnboardingState(
  orgId: string,
  patch: Partial<OnboardingState>,
  extra?: { display_name?: string; timezone?: string },
  /**
   * `soNoWizard`: writes only if the organization has NOT finished onboarding
   * and otherwise rejects with `org_ja_configurada`.
   */
  options?: { soNoWizard?: boolean },
): Promise<void> {
  const admin = createAdminClient();
  const { state } = await loadOnboardingState(orgId);
  // #3696: the company name and time zone travel in each member's snapshot; the
  // next step's header reads them there. `finally`: the conditional write below has three exits.
  try {
    await writeOnboardingPatch(admin, orgId, state, patch, extra, options);
  } finally {
    invalidateOrganization(orgId);
  }
}

async function writeOnboardingPatch(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
  state: OnboardingState,
  patch: Partial<OnboardingState>,
  extra: { display_name?: string; timezone?: string } | undefined,
  options: { soNoWizard?: boolean } | undefined,
): Promise<void> {
  const merged: OnboardingState = { ...state, ...patch };
  const update: Record<string, unknown> = { onboarding_state: merged };
  if (extra?.display_name) update.display_name = extra.display_name;
  if (extra?.timezone) update.timezone = extra.timezone;
  if (!options?.soNoWizard) {
    const { error } = await admin.from("organizations").update(update).eq("id", orgId);
    if (error) throw new OnboardingError("db_error", error.message);
    return;
  }
  // #2113: the welcome tab can stay open while onboarding is
  // completed in ANOTHER tab.
  const { data, error } = await admin
    .from("organizations")
    .update(update)
    .eq("id", orgId)
    .is("onboarded_at", null)
    .select("id");
  if (error) throw new OnboardingError("db_error", error.message);
  // With `.select("id")`, the PostgREST contract is an ARRAY of affected rows:
  if (Array.isArray(data) && data.length === 0) {
    throw new OnboardingError("org_ja_configurada", "Organization already set up.");
  }
}
