import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";
import { BudgetCard } from "@/components/ai/BudgetCard";
import { Card } from "@/components/ui/card";
import { getBudgetStatus } from "@/lib/ai/budget/check";
import {
  avaliarContextoCaro,
  LIMITE_DE_TOKENS_DE_ENTRADA,
  PROPOSITOS_DE_TURNO,
} from "@/lib/ai/usage/agente-caro";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { UsageDashboardClient } from "./_client";

export const dynamic = "force-dynamic";

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function singleParameter(v: string | string[] | undefined): string | undefined {
  if (Array.isArray(v)) return v[0];
  return v;
}

/** Expensive-context alert window: the same 30 days the page shows by default. */
const NOTICE_WINDOW_MS = 29 * 86_400_000;

type PageSupabase = Awaited<ReturnType<typeof createClient>>;

/**
 * How many TURN calls the agent made in the period and, when requested, how many
 * exceeded the input limit.
 */
async function countTurns(
  supabase: PageSupabase,
  orgId: string,
  agentId: string,
  sinceIso: string,
  untilIso: string,
  overLimit: boolean,
): Promise<number | null> {
  let query = supabase
    .from("llm_calls")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("agent_id", agentId)
    .in("purpose", [...PROPOSITOS_DE_TURNO])
    .gte("created_at", sinceIso)
    .lte("created_at", untilIso);
  if (overLimit) query = query.gt("input_tokens", LIMITE_DE_TOKENS_DE_ENTRADA);
  const { count, error } = await query;
  if (error) {
    logger.warn("ai_usage.contexto_caro_nao_medido", { agentId, error: error.message });
    return null;
  }
  return count ?? 0;
}

export default async function AiUsagePage({ searchParams }: PageProps) {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    redirect("/403");
  }

  const supabase = await createClient();
  const { data: agentRows } = await supabase
    .from("ai_agents")
    .select("id, name, is_default")
    .eq("organization_id", activeOrg.orgId)
    .order("is_default", { ascending: false })
    .order("name", { ascending: true });

  const agents = (agentRows ?? []).map(
    (a: { id: string; name: string; is_default?: boolean | null }) => ({
      id: a.id,
      name: a.name,
    }),
  );

  const sp = await searchParams;
  const initial = {
    agent_id: singleParameter(sp.agent_id),
    invocation_kind: singleParameter(sp.invocation_kind),
    from: singleParameter(sp.from),
    to: singleParameter(sp.to),
  };

  const budget = await getBudgetStatus(activeOrg.orgId);
  const isAdmin = ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin;
  const language = user.idioma;

  // Expensive-context alert (#4123): the share of turn calls over 100
  // thousand input tokens.
  const now = new Date();
  const sinceIso = new Date(now.getTime() - NOTICE_WINDOW_MS).toISOString();
  const untilIso = now.toISOString();
  const notices = (
    await Promise.all(
      agents.map(async (agent) => {
        const [modelCalls, overLimit] = await Promise.all([
          countTurns(supabase, activeOrg.orgId, agent.id, sinceIso, untilIso, false),
          countTurns(supabase, activeOrg.orgId, agent.id, sinceIso, untilIso, true),
        ]);
        const measurement =
          modelCalls === null || overLimit === null
            ? null
            : { chamadas: modelCalls, acima_do_limite: overLimit };
        return { agente: agent, aviso: avaliarContextoCaro(measurement) };
      }),
    )
  ).filter(({ aviso: notice }) => notice.avisa);

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{traduzir("AI usage", language)}</h1>
        <p className="text-sm text-muted-foreground">
          {traduzir(
            "How much artificial intelligence cost, how many times it was called, how many turns the agent made, how long a call takes and how many times it needed to call a person — over the last 30 days.",
            language,
          )}
        </p>
      </header>
      {notices.length > 0 && (
        <Card
          className="border-amber-500/40 bg-amber-500/5 p-4"
          data-testid="aviso-contexto-caro"
        >
          <p className="text-sm font-medium">{traduzir("Agent with expensive context", language)}</p>
          <ul className="mt-2 flex flex-col gap-1 text-sm text-muted-foreground">
            {notices.map(({ agente: agent, aviso: notice }) => (
              <li key={agent.id}>
                <span className="font-medium text-foreground">{agent.name}</span>
                {` — ${notice.percentual}% `}
                {traduzir(
                  "of the turn calls went over 100 thousand input tokens in the last 30 days",
                  language,
                )}
                {` (${notice.acima_do_limite.toLocaleString("pt-BR")} de ${notice.chamadas.toLocaleString("pt-BR")}).`}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">
            {traduzir(
              "Above 100 thousand input tokens, Claude Haiku 5.5 charges 5× for the whole call (input, output and cache). An oversized knowledge base, tools or history is usually the cause — reduce what goes into this agent's prompt.",
              language,
            )}
          </p>
        </Card>
      )}
      <BudgetCard initialData={budget} isAdmin={isAdmin} />
      <UsageDashboardClient agents={agents} initial={initial} />
    </div>
  );
}
