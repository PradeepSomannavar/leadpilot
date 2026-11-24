import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { avisoDeVazioDeCasos, lerLiberacaoDeCasos } from "@/lib/ai/cases/liberacao-de-casos";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";
import { CaseList } from "./_components/CaseList";

export const dynamic = "force-dynamic";

export default async function CasesPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  // GET/POST /api/v1/ai/cases require the agent role or higher
  // (`requireRole("agent")`). The route returns no data below that, so gate
  // the entire screen here.
  if (!activeOrg || ROLE_RANK[activeOrg.role] < ROLE_RANK.agent) redirect("/app");
  const idioma = user.idioma;

  // The queue belongs to the ORGANIZATION (the route lists `org.orgId`, not
  // an agent), so the "why is it empty?" explanation must also be organization-wide:
  const release = await lerLiberacaoDeCasos(createAdminClient(), activeOrg.orgId);
  const notice = avisoDeVazioDeCasos(release, {
    // `/app/ai/agents/[id]` returns 403 below manager; editing and publishing
    // a version requires admin (`_actions.ts`).
    podeVerAgente: ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager,
    podeEditar: ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin,
  });

  return (
    <div className="flex h-[calc(100dvh-3.5rem-var(--space-6)-max(var(--space-6),var(--rodape-ocupado,0px)))] min-h-0 flex-col sm:p-6">
      <CaseList aviso={notice} heading={
        <header>
          <h1 className="text-2xl font-semibold tracking-tight">{traduzir("Cases", idioma)}</h1>
          <p className="text-sm text-muted-foreground">
            {traduzir(
              "When the AI gets stuck on something only a human can solve, it opens a case here — and keeps talking with the customer while it waits for your response.",
              idioma,
            )}
          </p>
        </header>
      } />
    </div>
  );
}
