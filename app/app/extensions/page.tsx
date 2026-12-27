import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { ExtensionsManager } from "@/components/extensions/ExtensionsManager";
import { requireMfaProof, isMfaOutstandingStrict, requireAuth, resolveActiveOrg } from "@/lib/auth/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Extensions" };

export default async function ExtensionsPage() {
  const user = await requireAuth();
  // Installation actions here require the code to have been verified in this session
  // (`regraPlatformAdmin`); users with these actions verify it first, as in `/admin`.
  if (user.is_platform_admin && !user.support) await requireMfaProof(isMfaOutstandingStrict);
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  return (
    <ExtensionsManager
      key={activeOrg.orgId}
      organizationId={activeOrg.orgId}
      actorId={user.id}
      supportMode={Boolean(user.support)}
    />
  );
}
