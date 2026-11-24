import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { cadenciasLigadas } from "@/lib/cadencias/modulo";
import { createAdminClient } from "@/lib/supabase/admin";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { Construtor } from "./_components/Construtor";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cadence" };

export default async function CadenciaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  // Building a cadence is a decision for whoever manages prospecting, like the follow-ups.
  if (ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) redirect("/403");

  if (!(await cadenciasLigadas(createAdminClient(), activeOrg.orgId))) notFound();

  return <Construtor id={id} />;
}
