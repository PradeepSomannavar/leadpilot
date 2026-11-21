/**
 * Designer de automações — a mesma automação da aba Webhooks › Automações,
 * montada como caixas ligadas, no formato do construtor de follow-up.
 */
import { notFound, redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";

import { DesignerDeAutomacao } from "./_components/DesignerDeAutomacao";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function DesignerDeAutomacaoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // A mesma régua da tela Webhooks: só gerente ou administrador monta automação.
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  const canManage = !!activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;
  if (!canManage) redirect("/app/inbox");
  if (id !== "nova" && !UUID.test(id)) notFound();

  return (
    <div className="flex h-full flex-col">
      <DesignerDeAutomacao id={id} />
    </div>
  );
}
