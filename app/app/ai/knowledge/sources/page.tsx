import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { translate } from "@/lib/i18n/dicionario";
import { ROLE_RANK } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";
import { buildKeyState } from "@/lib/ai/embeddings/estado";
import { listAgentsUsingKnowledge } from "@/lib/ai/knowledge/agentes-que-usam";
import type { SourceRow } from "@/hooks/ai/useKnowledgeSources";
import { KnowledgeCollectionClient } from "./_client";

export const dynamic = "force-dynamic";

/** THE ORGANIZATION'S KNOWLEDGE BASE. */
export default async function KnowledgeCollectionPage() {
  const user = await requireAuth();
  // Local `t` instead of the hook: this is a SERVER component, where the
  // language is resolved in `user.idioma` (the person → organization → …
  const t = (text: string) => translate(text, user.idioma);
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    redirect("/403");
  }

  const supabase = await createClient();

  const [{ data: sourcesRaw }, { agentes: agentList }, keyState] = await Promise.all([
    supabase
      .from("ai_knowledge_sources")
      .select("*")
      .eq("organization_id", activeOrg.orgId)
      .order("created_at", { ascending: false }),
    // Who uses what. The screen needs to answer "if I archive this material,
    // who loses access to it?" Without that answer, archiving is …
    listAgentsUsingKnowledge(supabase, activeOrg.orgId),
    buildKeyState(supabase, activeOrg.orgId),
  ]);

  const initialSources = (sourcesRaw ?? []) as unknown as SourceRow[];

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("What the agent knows")}</h1>
        <p className="text-sm text-text-muted">
          {t(
            "The material from your business that assistants check before answering. Each assistant chooses, on its own screen, what it can read from here.",
          )}
        </p>
      </header>

      <KnowledgeCollectionClient
        initialSources={initialSources}
        initialChave={keyState}
        agentes={agentList}
      />
    </div>
  );
}
