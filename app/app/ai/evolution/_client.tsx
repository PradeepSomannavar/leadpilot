"use client";

import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import * as React from "react";
import Link from "next/link";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { EvolutionGaps } from "@/components/ai/EvolutionGaps";
import { EvolutionTimeline } from "@/components/ai/EvolutionTimeline";
import { useEvolution } from "@/hooks/ai/useEvolution";
import type { EvolutionPayload } from "@/lib/ai/evolution/aggregate";
import { useT } from "@/hooks/i18n/useT";

/**
 * The dashboard answers ONE question for the business owner: "What did my agent
 * learn this month, and what improved?"
 */

// DOLLARS: `outcome.cost_cents` comes from `llm_calls`, which `pricing.ts` records in USD cents.
const usd = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "USD" });

/**
 * The section is called "what CHANGED", but the payload covers only one period.
 * It does not include a comparison.
 */
const OUTCOME_DESCRIPTION =
  "What happened with your deals in this period. To see if it improved, change the dates above and compare with the previous month.";

/**
 * The first three figures in this section come from `lead_state_transitions`.
 * The agent's state machine is the only writer to that table in the repo.
 */
const WINS_EXPLANATION =
  "Clients the agent marked as closed. Deals your team closed manually, by moving the card on the board, aren't included here.";
const LOSSES_EXPLANATION =
  "Clients the agent marked as lost — a necessary counterpoint, because wins without losses next to them are misleading. It also doesn't count what your team marked manually.";
/**
 * "Progress" would imply forward movement, but `stage_transitions` counts every
 * transition: the agent's pipeline graph allows any stage to move to `lost`.
 */
const TRANSITIONS_EXPLANATION =
  "How many times the agent recorded that a client moved to a different step in the conversation — the sign that the conversation moved forward, not just happened. It includes changes to closed and to lost, so don't read it as progress only. Cards moved manually on the board aren't included here.";

/**
 * The numerator combines TWO sources with different guarantees: the current
 * runtime deduplicates by open episode.
 */
const HANDOFF_EXPLANATION =
  "Conversations the agent handed off to a human agent, per 100 messages received. Read it as an estimate: in general the same case counts only once, even if the client asks for help several times, but in some conversations it may count more than once.";

/**
 * One handoff in 5,000 messages is 0.02 per 100. Rounding to one decimal place
 * shows "0", which reads as "never needed a person".
 */
export function taxaDeAjuda(rate: number, t: (text: string) => string = (text) => text): string {
  if (rate <= 0) return "0";
  const perHundred = rate * 100;
  if (perHundred < 0.1) return t("less than 0.1 per 100");
  return `${perHundred.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} ${t("per 100")}`;
}

/**
 * With no customer service activity in the period, "0 cases needed a person"
 * misleadingly reads as "your AI handled everything".
 */
const NO_ACTIVITY_OUTCOME_DESCRIPTION =
  "There was no activity in this period, so the zeros below mean \"nothing happened,\" not \"it went badly.\" Change the dates above to a period with activity.";

/**
 * The description is chosen using only `messages_received`, even though this
 * function deliberately takes the entire `outcome`.
 */
export function descricaoResultado(
  outcome: EvolutionPayload["outcome"],
  t: (text: string) => string = (text) => text,
): string {
  return t(outcome.messages_received > 0 ? OUTCOME_DESCRIPTION : NO_ACTIVITY_OUTCOME_DESCRIPTION);
}

function formatNumber(n: number): string {
  return n.toLocaleString("pt-BR");
}

function formatShortDate(s: string, locale: string): string {
  return new Date(`${s}T00:00:00Z`).toLocaleDateString(locale, {
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  });
}

function Section({
  titulo: title,
  descricao: description,
  children,
  testId,
}: {
  titulo: string;
  descricao: string;
  children: React.ReactNode;
  testId: string;
}) {
  return (
    <section className="flex flex-col gap-3" data-testid={testId}>
      <div>
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        <p className="text-sm text-text-muted">{description}</p>
      </div>
      {children}
    </section>
  );
}

function StatCard({
  rotulo: label,
  valor: value,
  significa: explanation,
}: {
  rotulo: string;
  valor: string;
  /** Explain what the number means. Required: the number alone is not informative. */
  significa: string;
}) {
  return (
    <Card className="flex flex-col p-4">
      <p className="text-xs text-text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight">{value}</p>
      <p className="mt-2 text-xs leading-relaxed text-text-muted">{explanation}</p>
    </Card>
  );
}

/** Explain why the state is empty rather than showing a dash with no context. */
function EmptyState({
  texto: text,
  acoes: actions,
}: {
  texto: string;
  acoes?: Array<{ href: string; label: string }>;
}) {
  return (
    <div className="flex flex-col items-start gap-2 p-1">
      <p className="text-sm leading-relaxed text-text-muted">{text}</p>
      {actions && actions.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {actions.map((a) => (
            <Link
              key={a.href}
              href={a.href}
              className="text-sm font-medium text-accent underline underline-offset-4"
            >
              {a.label}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function DailyChart({
  titulo: title,
  significa: explanation,
  dados: data,
  cor: color,
  vazio: emptyState,
}: {
  titulo: string;
  significa: string;
  dados: Array<{ day: string; value: number }>;
  cor: string;
  vazio: React.ReactNode;
}) {
  const localeTag = useTagDeIdioma();
  const t = useT();
  const hasData = data.some((p) => p.value > 0);
  const total = data.reduce((acc, p) => acc + p.value, 0);
  return (
    <Card className="p-4">
      <h3 className="text-sm font-medium">{title}</h3>
      <p className="mt-1 text-xs leading-relaxed text-text-muted">{explanation}</p>
      {!hasData ? (
        <div className="mt-4">{emptyState}</div>
      ) : (
        <>
          <p className="mt-3 text-2xl font-semibold tracking-tight">
            {formatNumber(total)}{" "}
            <span className="text-xs font-normal text-text-muted">{t("in the period")}</span>
          </p>
          <div className="mt-2">
            <ResponsiveContainer width="100%" height={160}>
              <LineChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" className="stroke-border/50" />
                <XAxis
                  dataKey="day"
                  tickFormatter={(v) => formatShortDate(v, localeTag)}
                  tick={{ fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  interval="preserveStartEnd"
                />
                <YAxis
                  tick={{ fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  allowDecimals={false}
                  width={36}
                />
                <Tooltip
                  formatter={(v) => [formatNumber(Number(v)), t("on the day")]}
                  labelFormatter={(l) => formatShortDate(String(l), localeTag)}
                  contentStyle={{
                    borderRadius: "8px",
                    fontSize: "12px",
                    border: "1px solid var(--color-border)",
                    background: "var(--color-surface)",
                  }}
                />
                <Line type="monotone" dataKey="value" stroke={color} strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </Card>
  );
}

function Ranking({
  titulo: title,
  significa: explanation,
  contagem: counts,
  vazio: emptyState,
}: {
  titulo: string;
  significa: string;
  contagem: Record<string, number>;
  vazio: React.ReactNode;
}) {
  const rows = Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);
  const maxCount = rows[0]?.[1] ?? 0;
  return (
    <Card className="p-4">
      <h3 className="text-sm font-medium">{title}</h3>
      <p className="mt-1 text-xs leading-relaxed text-text-muted">{explanation}</p>
      {rows.length === 0 ? (
        <div className="mt-4">{emptyState}</div>
      ) : (
        <ul className="mt-3 flex flex-col gap-2">
          {rows.map(([name, count]) => (
            <li key={name} className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate text-sm" title={name}>
                  {name}
                </span>
                <span className="shrink-0 text-sm tabular-nums text-text-muted">
                  {formatNumber(count)}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-surface-elevated">
                <div
                  className="h-1.5 rounded-full bg-accent"
                  style={{ width: `${maxCount > 0 ? Math.max(4, (count / maxCount) * 100) : 0}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function LoadingState() {
  return (
    <div className="flex flex-col gap-4" data-testid="evolution-carregando">
      <div className="grid gap-3 sm:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <Card key={i} className="p-4">
            <Skeleton className="h-3 w-28" />
            <Skeleton className="mt-2 h-8 w-16" />
            <Skeleton className="mt-3 h-3 w-full" />
          </Card>
        ))}
      </div>
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

export function EvolutionClient({ defaultRange }: { defaultRange: { from: string; to: string } }) {
  const t = useT();
  const [from, setFrom] = React.useState(defaultRange.from);
  const [to, setTo] = React.useState(defaultRange.to);
  const q = useEvolution({ from, to });

  return (
    <div className="flex flex-col gap-8">
      <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end sm:gap-4">
        <div className="flex-1">
          <p className="text-sm font-medium">{t("Period analyzed")}</p>
          <p className="text-xs text-text-muted">
            {t(
              "All the numbers on this page are only for this range. Change the dates to compare one month with another.",
            )}
          </p>
        </div>
        <div className="flex gap-3">
          <div className="space-y-1">
            <Label htmlFor="evolution-de" className="text-xs text-text-muted">
              {t("Of")}
            </Label>
            <Input
              id="evolution-de"
              type="date"
              value={from}
              max={to}
              onChange={(e) => setFrom(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="evolution-ate" className="text-xs text-text-muted">
              {t("Until")}
            </Label>
            <Input
              id="evolution-ate"
              type="date"
              value={to}
              min={from}
              onChange={(e) => setTo(e.target.value)}
            />
          </div>
        </div>
      </Card>

      {q.error ? (
        <Card className="p-6 text-sm" data-testid="evolution-erro">
          {t(
            "We couldn't load the numbers right now. Reload the page in a few moments — if it keeps happening, let whoever manages your installation know.",
          )}
        </Card>
      ) : !q.data ? (
        <LoadingState />
      ) : (
        <Content payload={q.data} />
      )}
    </div>
  );
}

function Content({ payload }: { payload: NonNullable<ReturnType<typeof useEvolution>["data"]> }) {
  const t = useT();
  const { learned, activity, outcome, gaps } = payload;

  const sumValues = (s: Array<{ value: number }>) => s.reduce((a, p) => a + p.value, 0);
  // Keep separate counts rather than one boolean: each "nothing is blocked"
  // message refers to a different source, so one check could show them all.
  const searchCount = sumValues(activity.series.knowledge_searches);
  const decisionCount = sumValues(activity.series.router_decisions);

  return (
    <>
      <Section
        testId="bloco-aprendeu"
        titulo={t("What your agent learned")}
        descricao={t("Everything that went into its head this period, and where it came from.")}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <StatCard
            rotulo={t("Rules you taught")}
            valor={formatNumber(learned.memory_entries)}
            significa={t(
              "Instructions published in AI Memory. They apply to every conversation, from all agents.",
            )}
          />
          <StatCard
            rotulo={t("Improvements you approved")}
            valor={formatNumber(learned.proposals_applied)}
            significa={t(
              "Suggestions the system drew from its own conversations, which you reviewed and accepted.",
            )}
          />
          <StatCard
            rotulo={t("Installed skills")}
            valor={formatNumber(learned.skills_installed)}
            significa={t(
              "Skills the agent started loading when the conversation calls for them — for example, booking an appointment.",
            )}
          />
        </div>
        <Card className="p-4">
          <h3 className="text-sm font-medium">{t("Learning timeline")}</h3>
          <p className="mt-1 text-xs text-text-muted">
            {t("Each line is something new the agent learned, in the order it happened.")}
          </p>
          <div className="mt-3">
            {learned.timeline.length === 0 ? (
               // Use a single message: the timeline and the three counters above share
               // the same sources, so `timeline.length === 0` covers all three.
              <EmptyState
                texto={t(
                  "Your agent hasn't learned anything in this period yet. It learns three ways: you publish a rule in AI Memory, you approve an improvement suggestion in the agent's Proposals tab, or you install a skill in AI Skills.",
                )}
                acoes={[
                  { href: "/app/ai/memory", label: t("Publish a rule") },
                  { href: "/app/ai/agents", label: t("View improvement suggestions") },
                  { href: "/app/ai/skills", label: t("Install a skill") },
                ]}
              />
            ) : (
              <EvolutionTimeline items={learned.timeline} />
            )}
          </div>
        </Card>
      </Section>

      <Section
        testId="bloco-fez"
        titulo={t("What it did")}
        descricao={t("The day-to-day work: how many times it used each resource you gave it.")}
      >
        <div className="grid gap-3 lg:grid-cols-3">
          <DailyChart
            titulo={t("Skills used")}
            significa={t(
              "How many times the agent pulled in a specialized skill to handle the conversation.",
            )}
            dados={activity.series.skill_activations}
            cor="hsl(262 83% 58%)"
            vazio={
              <EmptyState
                texto={t(
                  "No skill was used. Either the agent doesn't have any installed yet, or the conversations in this period didn't call for one.",
                )}
                acoes={[{ href: "/app/ai/skills", label: t("View available skills") }]}
              />
            }
          />
          <DailyChart
            titulo={t("Routed conversations")}
            significa={t(
              "How many times the system read what the client wanted and chose which support should respond.",
            )}
            dados={activity.series.router_decisions}
            cor="hsl(199 89% 48%)"
            vazio={
              <EmptyState
                texto={t(
                  "No conversation was routed. This only happens on numbers that have a router configured — without one, everything falls into standard support.",
                )}
                acoes={[{ href: "/app/ai/routers", label: t("Configure a router") }]}
              />
            }
          />
          <DailyChart
            titulo={t("Queries to your materials")}
            significa={t(
              "How many times the agent looked for the answer in what you wrote, instead of improvising.",
            )}
            dados={activity.series.knowledge_searches}
            cor="hsl(142 76% 36%)"
            vazio={
              <EmptyState
                texto={t(
                  "The agent didn't consult your materials. Either there's nothing published in the knowledge base, or the conversations never needed it.",
                )}
                acoes={[{ href: "/app/ai/knowledge/sources", label: t("Publish material") }]}
              />
            }
          />
        </div>
        {/* Separate series by design (#1877): a team member's search is neither
            agent activity nor a customer question. Adding it to the chart above
            would misrepresent both. */}
        <DailyChart
          titulo={t("Team queries to the library")}
          significa={t(
            "How many times someone on the team asked the library through the box next to the conversation. Doesn't count toward the agent's numbers.",
          )}
          dados={activity.series.knowledge_searches_equipe}
          cor="hsl(32 95% 44%)"
          vazio={
            <EmptyState
              texto={t("Nobody on the team queried the library from the conversation in this period.")}
              acoes={[{ href: "/app/inbox", label: t("View conversations") }]}
            />
          }
        />
        <div className="grid gap-3 md:grid-cols-2">
          <Ranking
            titulo={t("Most used skills")}
            significa={t("Where the agent needed specialized knowledge the most.")}
            contagem={activity.by_skill}
            vazio={
              <EmptyState
                texto={t("No skill was used in this period, so there's nothing to rank.")}
                acoes={[{ href: "/app/ai/skills", label: t("View available skills") }]}
              />
            }
          />
          <Ranking
            titulo={t("Most requested topics")}
            significa={t(
              "What clients wanted most, based on what the router understood from each conversation.",
            )}
            contagem={activity.by_intent}
            vazio={
              <EmptyState
                texto={t(
                  "No conversation was classified by topic. Topics are the ones you register in your number's router.",
                )}
                acoes={[{ href: "/app/ai/routers", label: t("Register topics") }]}
              />
            }
          />
        </div>
      </Section>

      <Section
        testId="bloco-resultado"
        titulo={t("What changed in the outcome")}
        descricao={descricaoResultado(outcome, t)}
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <StatCard
            rotulo={t("Deals closed by the agent")}
            valor={formatNumber(outcome.won)}
            significa={t(WINS_EXPLANATION)}
          />
          <StatCard
            rotulo={t("Deals lost by the agent")}
            valor={formatNumber(outcome.lost)}
            significa={t(LOSSES_EXPLANATION)}
          />
          <StatCard
            rotulo={t("Support step changes")}
            valor={formatNumber(outcome.stage_transitions)}
            significa={t(TRANSITIONS_EXPLANATION)}
          />
          <StatCard
            rotulo={t("Cases that needed a person")}
            valor={taxaDeAjuda(outcome.handoff_rate, t)}
            significa={t(HANDOFF_EXPLANATION)}
          />
          <StatCard
            rotulo={t("AI cost in the period")}
            valor={usd.format(outcome.cost_cents / 100)}
            significa={t("What you paid AI providers for all of this to happen.")}
          />
        </div>
      </Section>

      <Section
        testId="bloco-travando"
        titulo={t("What's holding it back")}
        descricao={t(
          "Each line here is something limiting your agent, and what to do about it — sometimes it's up to you, sometimes to whoever manages your installation.",
        )}
      >
        <EvolutionGaps gaps={gaps} buscas={searchCount} decisoes={decisionCount} />
      </Section>
    </>
  );
}
