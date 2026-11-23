"use client";
import { useSearchParams } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useAiUsage, type AiUsageFilters } from "@/hooks/ai/useAiUsage";
import { UsageFilters, type UsageFiltersAgent } from "@/components/ai/UsageFilters";
import { UsageChart } from "@/components/ai/UsageChart";
import { formatCentsUSD } from "@/lib/money";
import { useT } from "@/hooks/i18n/useT";

interface Props {
  agents: UsageFiltersAgent[];
  initial: {
    agent_id?: string;
    invocation_kind?: string;
    from?: string;
    to?: string;
  };
}

/** Custo por turno costuma ficar abaixo de um centavo: duas casas mostrariam US$ 0,00. */
function formatPreciseUsdCents(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 4,
  });
}

function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <Card className="p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </Card>
  );
}

function StatSkeletons() {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 6 }).map((_, i) => (
        <Card key={i} className="p-4">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="mt-2 h-8 w-32" />
        </Card>
      ))}
    </div>
  );
}

function ChartSkeletons() {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="rounded-lg border bg-card p-4">
          <Skeleton className="h-3 w-32" />
          <Skeleton className="mt-4 h-[200px] w-full" />
        </div>
      ))}
    </div>
  );
}

export function UsageDashboardClient({ agents, initial }: Props) {
  const t = useT();
  const searchParams = useSearchParams();

  const filters: AiUsageFilters = {
    agent_id: searchParams.get("agent_id") ?? undefined,
    invocation_kind: searchParams.get("invocation_kind") ?? undefined,
    from: searchParams.get("from") ?? undefined,
    to: searchParams.get("to") ?? undefined,
  };

  const q = useAiUsage(filters);
  // The "Usage type" options come from the same query WITHOUT the type filter:
  const withoutType = useAiUsage({ ...filters, invocation_kind: undefined });
  const kinds = Object.keys(withoutType.data?.by_kind ?? {});

  return (
    <div className="flex flex-col gap-6">
      <UsageFilters agents={agents} kinds={kinds} initial={initial} />

      {q.isLoading || !q.data ? (
        <>
          <StatSkeletons />
          <ChartSkeletons />
        </>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <StatCard
              label={t("Cost in the period")}
              // DOLLARS: this screen showed the SAME number in two currencies: the
              // budget card above in US$ and this StatCard in R$, two centimeters below.
              value={formatCentsUSD(q.data.totals.cost_cents)}
            />
            {/*
              This card was called "AI customer service" and counted
              `llm_calls` rows: model CALLS. One agent turn makes several
              (tools, classifiers), so the count overstated customer service
              volume. The neighboring card counts turns.
            */}
            <StatCard
              label={t("AI calls")}
              value={q.data.totals.invocations.toLocaleString("pt-BR")}
              hint={t("each agent reply can make several")}
            />
            {/*
              Turn = a distinct job with a successful `agent_turn` or `followup_turn`
              call (follow-up, migration 9097), and
              its cost is the entire job's cost even with a filter. `llm_calls.job_id`
              becomes null when queue cleanup deletes the job, so old turns
              no longer count. The hint states that instead of hiding it.
            */}
            <StatCard
              label={t("Agent turns")}
              value={q.data.totals.agent_turns.toLocaleString("pt-BR")}
              hint={
                q.data.totals.avg_cost_per_turn_cents === null
                  ? t("no turns in the period")
                  : `${t("average cost per turn:")} ${formatPreciseUsdCents(q.data.totals.avg_cost_per_turn_cents)} · ${t("only counts the turns the queue still keeps (default: 90 days)")}`
              }
            />
            <StatCard
              label={t("Cache rate")}
              // With no cacheable calls in this slice there is nothing to measure: "0%" would look
              // like a broken cache, the false alarm #4362 removes from the screen.
              value={
                q.data.totals.cacheable_invocations === 0
                  ? "—"
                  : `${(q.data.totals.cache_hit_rate * 100).toLocaleString("pt-BR", {
                      maximumFractionDigits: 1,
                    })}%`
              }
              hint={
                q.data.totals.cacheable_invocations === 0
                  ? t("no call in the period exceeds the size the provider keeps in cache")
                  : t(
                      "of the call text the provider keeps in cache (input ≥ 1,024 tokens); smaller ones are left out of the count",
                    )
              }
            />
            <StatCard
              label={t("Passed to a person")}
              value={`${(q.data.totals.handoff_rate * 100).toFixed(2)}%`}
              hint={t("the higher, the more help the AI needed")}
            />
            {/*
              "p95" means 95 out of 100 calls took NO LONGER than this. It is an
              honest measure (averages hide the slow cases), but the label should not
              be the acronym. It measures ONE model call. An agent turn chains
              several calls together, so this is not how long the customer
              waited for a reply. The old "Response time" label
              promised the latter and measured the former.
            */}
            <StatCard
              label={t("Time for one AI call")}
              value={`${(q.data.totals.p95_latency_ms / 1000).toLocaleString("pt-BR", {
                maximumFractionDigits: 1,
              })} s`}
              hint={`${t("most respond in")} ${(
                q.data.totals.p50_latency_ms / 1000
              ).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s; ${t("this is the common worst case")}`}
            />
          </div>

          <UsageChart payload={q.data} />
        </>
      )}
    </div>
  );
}
