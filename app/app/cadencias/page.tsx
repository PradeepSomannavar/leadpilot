import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { cadencesOn } from "@/lib/cadencias/modulo";
import { createAdminClient } from "@/lib/supabase/admin";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { CadenceList } from "./_components/ListaDeCadencias";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sequences" };

export default async function CadencesPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) redirect("/403");

  if (!(await cadencesOn(createAdminClient(), activeOrg.orgId))) notFound();

  return <CadenceList />;
}
