import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";

import { PainelDeProvedores } from "./_components/PainelDeProvedores";

export const dynamic = "force-dynamic";

/** Where the business owner views and chooses which AI handles each part of the system. */
export default async function ProvedoresPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) redirect("/403");

  return <PainelDeProvedores />;
}
