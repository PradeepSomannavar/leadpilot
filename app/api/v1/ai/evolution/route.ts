/** GET /api/v1/ai/evolution — the AI Evolution Panel (Harness Phase 4). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { aggregateEvolution, type EvolutionInput } from "@/lib/ai/evolution/aggregate";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 90;
const ROW_CAP = 50_000;

const querySchema = z.object({
  from: z.string().regex(DAY_RE).optional(),
  to: z.string().regex(DAY_RE).optional(),
});

function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}
function endOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 59, 999));
}
function parseDayUtc(s: string): Date {
  return new Date(`${s}T00:00:00.000Z`);
}

function resolveRange(qs: { from?: string; to?: string }): { from: Date; to: Date } {
  const now = new Date();
  const to = qs.to ? parseDayUtc(qs.to) : startOfUtcDay(now);
  let from = qs.from ? parseDayUtc(qs.from) : startOfUtcDay(new Date(now.getTime() - 29 * 86_400_000));
  const diffDays = Math.round((to.getTime() - from.getTime()) / 86_400_000);
  if (diffDays > MAX_RANGE_DAYS - 1) from = new Date(to.getTime() - (MAX_RANGE_DAYS - 1) * 86_400_000);
  if (from.getTime() > to.getTime()) from = to;
  return { from: startOfUtcDay(from), to: startOfUtcDay(to) };
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("manager", { requestId, resource: "ai_evolution" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const orgId = authz.org.orgId;

  const parsed = querySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams.entries()));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid filters."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const range = resolveRange(parsed.data);
  const fromIso = range.from.toISOString();
  const toIso = endOfUtcDay(range.to).toISOString();
  const supabase = await createClient();

  /**
   * One source being down can't erase the whole panel: its block shows up
   * zeroed and the others keep telling the story.
   */
  function sourceFailed(table: string, error: { message: string }): void {
    console.warn(`[ai-evolution] leitura de ${table} falhou`, {
      requestId,
      table: table,
      error: error.message,
    });
  }

  /** Base of EVERY read: the JWT's org and the SAME window that goes in `input.range`. */
  function windowQuery(table: string, columns: string, dateColumn: string, countOnly = false) {
    return supabase
      .from(table)
      .select(columns, countOnly ? { count: "exact", head: true } : undefined)
      .eq("organization_id", orgId)
      .gte(dateColumn, fromIso)
      .lte(dateColumn, toIso);
  }

  async function readRows<T>(table: string, columns: string, dateColumn: string): Promise<T[]> {
    // `order` before `limit`: without it, WHICH rows come back when hitting the cap is
    // undefined — the daily series become an arbitrary sample and the cost …
    const { data, error } = await windowQuery(table, columns, dateColumn)
      .order(dateColumn, { ascending: true })
      .limit(ROW_CAP);
    if (error) {
      sourceFailed(table, error);
      return [];
    }
    const rows = (data ?? []) as T[];
    // Cap hit: the panel is showing a SLICE, not the period.
    if (rows.length === ROW_CAP) {
      sourceFailed(table, { message: `row cap of ${ROW_CAP} reached — period truncated` });
    }
    return rows;
  }

  /**
   * Count without bringing rows: `head: true` returns only the `count`. Counting the page
   * size would give `ROW_CAP` as the answer — a distorted rate.
   */
  async function countRows(table: string, dateColumn: string, extraEq: [string, string]): Promise<number> {
    const { count, error } = await windowQuery(table, "id", dateColumn, true).eq(extraEq[0], extraEq[1]);
    if (error) {
      sourceFailed(table, error);
      return 0;
    }
    return count ?? 0;
  }

  const [
    memoryEntries,
    proposalsApplied,
    skillInstalls,
    skillActivations,
    routerDecisions,
    knowledgeSearches,
    stageTransitions,
    llmCalls,
    inboundCount,
    handoffInbox,
    handoffEvents,
    stages,
  ] = await Promise.all([
    readRows<{ created_at: string; title: string }>("org_memory_entries", "created_at, title", "created_at"),
    // `applied_at` is null while the proposal hasn't been applied, and `NULL` doesn't
    // satisfy `gte`/`lte` — the window alone already leaves the non-applied ones out.
    readRows<{ applied_at: string; type: string; content: string }>(
      "flywheel_distiller_proposals",
      "applied_at, type, content",
      "applied_at",
    ),
    // Skills installed in the period: the pointers of the org ITSELF (the platform
    // catalog has a null `organization_id` and isn't a tenant install — the …
    readRows<{ updated_at: string; name: string }>("skill_pointers", "updated_at, name", "updated_at"),
    readRows<{ created_at: string; skill_name: string }>("skill_activations", "created_at, skill_name", "created_at"),
    // `router_id` comes along: null is the turn of a number WITHOUT a router (#4340),
    // which `aggregateEvolution` leaves out of every count.
    readRows<{ created_at: string; outcome: string; intent_name: string | null; router_id: string | null }>(
      "ai_router_decisions",
      "created_at, outcome, intent_name, router_id",
      "created_at",
    ),
    readRows<{ created_at: string; hits: number; top_score: number | null; threshold: number; author_kind: string }>(
      "knowledge_searches",
      "created_at, hits, top_score, threshold, author_kind",
      "created_at",
    ),
    readRows<{ created_at: string; to_stage: string }>("lead_state_transitions", "created_at, to_stage", "created_at"),
    readRows<{ cost_cents: number | null }>("llm_calls", "cost_cents", "created_at"),
    countRows("messages", "created_at", ["direction", "inbound"]),
    // ⚠️ TWO HANDOFF SOURCES, ON PURPOSE — don't "simplify" it to one.
    countRows("agent_inbox_items", "created_at", ["kind", "handoff"]),
    countRows("event_log", "created_at", ["event_type", "ai.handoff_triggered"]),
    // Declared funnel mapping: which agent steps each pipeline receives.
    // Without a date window — it's the CURRENT state of the funnel, not an event of the period.
    supabase
      .from("crm_stages")
      .select("agent_stage_hint, crm_pipelines!inner(name)")
      .eq("organization_id", orgId)
      .eq("crm_pipelines.organization_id", orgId)
      .eq("is_archived", false)
      .limit(ROW_CAP),
  ]);

  if (stages.error) sourceFailed("crm_stages", stages.error);

  const byPipeline = new Map<string, Array<string | null>>();
  for (const r of (stages.data ?? []) as Array<{
    agent_stage_hint: string | null;
    crm_pipelines: { name: string } | { name: string }[];
  }>) {
    const p = Array.isArray(r.crm_pipelines) ? r.crm_pipelines[0] : r.crm_pipelines;
    if (!p) continue;
    const list = byPipeline.get(p.name) ?? [];
    list.push(r.agent_stage_hint);
    byPipeline.set(p.name, list);
  }

  const input: EvolutionInput = {
    range,
    memoryEntries,
    proposalsApplied,
    skillInstalls,
    skillActivations,
    routerDecisions,
    knowledgeSearches,
    stageTransitions,
    // ⚠️ MANDATORY COERCION. `cost_cents` is `numeric`, and the aggregator passes this
    // total through without touching it.
    costCents: llmCalls.reduce((acc, c) => acc + Number(c.cost_cents ?? 0), 0),
    inboundCount,
    handoffCount: handoffInbox + handoffEvents,
    pipelines: [...byPipeline.entries()].map(([name, hints]) => ({ name, hints })),
  };

  return ok(aggregateEvolution(input), { requestId });
}
