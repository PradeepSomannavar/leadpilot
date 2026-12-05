import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { dadosDoPasso } from "@/app/actions/onboarding/montarQuadro";
import { QuadroClient } from "./_client";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/** "Onde ele organiza" — o quadro de clientes. */
export default async function FunilPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/login");
  const idioma = user.idioma;

  const { atual, sugestao } = await dadosDoPasso(activeOrg.orgId, activeOrg.name);

  return (
    <div className="space-y-6">
      <header>
        <h2 className="text-2xl font-semibold tracking-tight">
          {translate("Where it organizes your clients", idioma)}
        </h2>
        <p className="text-sm text-muted-foreground">
          {translate(
            "Each client becomes a card that moves through these columns. It moves the card itself as the conversation progresses — that's why each column also says when it should use it.",
            idioma,
          )}
        </p>
      </header>
      <QuadroClient atual={atual} sugestao={sugestao} />
    </div>
  );
}
