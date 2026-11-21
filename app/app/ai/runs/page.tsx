import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";

import { ExecucoesDeIa } from "./_components/ExecucoesDeIa";

export const dynamic = "force-dynamic";

/** O que a IA fez — e por que falhou quando falhou. */
export default async function ExecucoesPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) redirect("/403");

  return <ExecucoesDeIa />;
}
