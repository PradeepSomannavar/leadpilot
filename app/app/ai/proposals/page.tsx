import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { ProposalsList } from "./_components/ProposalsList";

export const dynamic = "force-dynamic";

/** Propostas — as próximas ações que o assistente sugeriu, em lista. */
export default async function ProposalsPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  const canDecide = ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent;
  const language = user.idioma;

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{traduzir("Proposals", language)}</h1>
        <p className="text-sm text-muted-foreground">
          {traduzir(
            "Next steps the assistant suggested that are waiting for your decision. Both approve and ignore get logged — ignoring is a decision, not the absence of one.",
            language,
          )}
        </p>
      </header>
      <ProposalsList canDecide={canDecide} />
    </div>
  );
}
