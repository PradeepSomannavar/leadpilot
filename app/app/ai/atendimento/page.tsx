import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { translate } from "@/lib/i18n/dicionario";
import { ROLE_RANK } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";
import type { FollowupFlowPointerRow } from "@/hooks/followup/useFollowupFlows";
import { FlowsList } from "../followups/_components/FlowsList";
import { HowToUse } from "./_components/ComoUsar";

export const dynamic = "force-dynamic";

const FLOW_COLUMNS = "id, name, status, active_version_id, handoff_policy, updated_at";

/**
 * CUSTOMER SERVICE flows page (`atendimento` surface). Unlike Follow-ups
 * (re-engagement triggered by a timer), these flows guide questions …
 */
export default async function CustomerServiceFlowsPage() {
  const user = await requireAuth();
  const t = (text: string) => translate(text, user.idioma);
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  const supabase = await createClient();
  const { data } = await supabase
    .from("followup_flow_pointers")
    .select(FLOW_COLUMNS)
    .eq("organization_id", activeOrg.orgId)
    .eq("surface", "atendimento")
    .order("updated_at", { ascending: false });

  const flows = (data ?? []) as unknown as FollowupFlowPointerRow[];
  const canWrite = ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("Support flows")}</h1>
          <p className="text-sm text-text-muted">
            {t(
              "Questions the AI asks during the conversation, in order, and what to do when it finishes — the data is stored per client.",
            )}
          </p>
        </div>
      </header>
      <HowToUse t={t} />
      <FlowsList initialData={flows} canWrite={canWrite} surface="atendimento" />
    </div>
  );
}
