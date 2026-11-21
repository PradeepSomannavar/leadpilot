import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";

import { DossieDoFollowup } from "./_components/DossieDoFollowup";

export const dynamic = "force-dynamic";

/** O dossiê de UM follow-up. */
export default async function DossieDoFollowupPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  return <DossieDoFollowup id={id} canWrite={ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager} />;
}
