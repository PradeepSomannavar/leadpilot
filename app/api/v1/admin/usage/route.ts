import { type NextRequest } from "next/server";
import { z } from "zod";
import {
  falhaDaEscritaDePlatformAdmin,
  requirePlatformAdmin,
} from "@/lib/auth/requirePlatformAdmin";
import { createAdminClient } from "@/lib/supabase/admin";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { randomUUID } from "node:crypto";
import { lerPaginasDeUso } from "@/lib/admin/usage-pages";

// Schemas

const querySchema = z.object({
  range: z.enum(["7d", "30d", "90d"]).default("30d"),
  tenant_id: z.string().uuid().optional(),
});

// Types

export interface UsageTenantRow {
  organization_id: string;
  tenant_name: string;
  tenant_slug: string;
  messages_count: number;
  ai_invocations_count: number;
  ai_tokens_total: number;
  ai_cost_cents: number;
  /** Calls whose price has not been recorded yet; this is not equivalent to zero cost. */
  ai_unpriced_count?: number;
  conversations_count: number;
  /**
   * Name of the agent published for this organization — the highest-priority
   * agent when more than one exists.
   */
  agent_name: string | null;
}

export interface DailyPoint {
  date: string;
  count: number;
}

export interface DailyCostPoint {
  date: string;
  cents: number;
}

export interface DailyTokensPoint {
  date: string;
  tokens: number;
}

export interface UsageSeries {
  messages: DailyPoint[];
  ai_cost: DailyCostPoint[];
  ai_tokens: DailyTokensPoint[];
}

export interface UsageData {
  range: "7d" | "30d" | "90d";
  tenants: UsageTenantRow[];
  series: UsageSeries;
}

// GET /api/v1/admin/usage

export async function GET(req: NextRequest) {
  const requestId = randomUUID();

  let adminCtx: Awaited<ReturnType<typeof requirePlatformAdmin>>;
  try {
    adminCtx = await requirePlatformAdmin();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }

  const parsed = querySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams.entries()));
  if (!parsed.success) {
    return fail("validation_error", "Invalid query params", 400, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const { range, tenant_id } = parsed.data;
  const rangeMap: Record<string, number> = { "7d": 7, "30d": 30, "90d": 90 };
  const days = rangeMap[range] ?? 30;

  const admin = createAdminClient();

  // Per-tenant aggregates

  // Fetch organizations first (need name/slug)
  let orgsQuery = admin.from("organizations").select("id, display_name, slug");
  if (tenant_id) {
    orgsQuery = orgsQuery.eq("id", tenant_id);
  }
  const { data: orgs, error: orgsError } = await orgsQuery;
  if (orgsError) {
    return fail("db_error", "Failed to fetch organizations", 500, { requestId });
  }

  const orgMap = new Map(
    (orgs ?? []).map((o: { id: string; display_name: string; slug: string }) => [
      o.id,
      { display_name: o.display_name, slug: o.slug },
    ]),
  );

  const orgIds = (orgs ?? []).map((o: { id: string }) => o.id);

  // Internal messages are excluded from totals (spec 21, path 10): they are
  // stored in the database, but platform usage measures operations, not internal traffic. …
  let pessoais: string[] = [];
  if (orgIds.length > 0) {
    const { data: marked } = await admin
      .from("contacts")
      .select("id")
      .in("organization_id", orgIds)
      .eq("is_personal", true)
      .limit(2000);
    pessoais = ((marked ?? []) as Array<{ id: string }>).map((c) => c.id);
  }

  // UTC calendar days, including today: the table and charts measure [from,to).
  const endDate = new Date();
  endDate.setUTCHours(0, 0, 0, 0);
  endDate.setUTCDate(endDate.getUTCDate() + 1);
  const startDate = new Date(endDate);
  startDate.setUTCDate(startDate.getUTCDate() - days);
  const startIso = startDate.toISOString();
  const endIso = endDate.toISOString();
  interface UsageRow {
    id: string;
    organization_id: string;
    created_at: string;
    input_tokens?: number | null;
    output_tokens?: number | null;
    cost_cents?: number | null;
  }
  const readUsage = (table: "messages" | "conversations" | "llm_calls", columns: string) =>
    lerPaginasDeUso<UsageRow>((after, size) => {
      let query = admin
        .from(table)
        .select(columns)
        .in("organization_id", orgIds)
        .gte("created_at", startIso)
        .lt("created_at", endIso);
      if (table === "messages" && pessoais.length > 0) {
        query = query.not("contact_id", "in", `(${pessoais.join(",")})`);
      }
      if (after !== null) query = query.gt("id", after);
      return query.order("id", { ascending: true }).limit(size) as unknown as PromiseLike<{
        data: UsageRow[] | null;
        error: unknown;
      }>;
    });
  let messageRows: UsageRow[] = [],
    conversations: UsageRow[] = [],
    calls: UsageRow[] = [];
  if (orgIds.length > 0) {
    try {
      [messageRows, conversations, calls] = await Promise.all([
        readUsage("messages", "id, organization_id, created_at"),
        readUsage("conversations", "id, organization_id, created_at"),
        readUsage(
          "llm_calls",
          "id, organization_id, created_at, input_tokens, output_tokens, cost_cents",
        ),
      ]);
    } catch {
      return fail("db_error", "Couldn't read the full usage period.", 500, {
        requestId,
      });
    }
  }
  const messagesCountMap = new Map<string, number>();
  const convsCountMap = new Map<string, number>();
  const aiInvCountMap = new Map<string, number>();
  const aiTokensMap = new Map<string, number>();
  const aiCostMap = new Map<string, number>();
  const aiUnpricedMap = new Map<string, number>();
  const msgDayMap = new Map<string, number>();
  const aiCostDayMap = new Map<string, number>();
  const aiTokensDayMap = new Map<string, number>();
  const sum = (totalsByOrg: Map<string, number>, key: string, value = 1) =>
    totalsByOrg.set(key, (totalsByOrg.get(key) ?? 0) + value);
  for (const row of messageRows) {
    sum(messagesCountMap, row.organization_id);
    sum(msgDayMap, row.created_at.slice(0, 10));
  }
  for (const row of conversations) sum(convsCountMap, row.organization_id);
  for (const row of calls) {
    const tokens = (row.input_tokens ?? 0) + (row.output_tokens ?? 0);
    const day = row.created_at.slice(0, 10);
    sum(aiInvCountMap, row.organization_id);
    sum(aiTokensMap, row.organization_id, tokens);
    sum(aiTokensDayMap, day, tokens);
    sum(aiCostMap, row.organization_id, row.cost_cents ?? 0);
    if (row.cost_cents == null) sum(aiUnpricedMap, row.organization_id);
    sum(aiCostDayMap, day, row.cost_cents ?? 0);
  }

  // ---- published agent per organization ----
  const agentNameByOrg: Record<string, string> = {};
  if (orgIds.length > 0) {
    const { data: agentRows, error: agentErr } = await admin
      .from("ai_agents")
      .select("organization_id, name, priority")
      .in("organization_id", orgIds)
      .is("archived_at", null)
      .not("published_version_id", "is", null)
      .order("priority", { ascending: false });
    if (!agentErr && agentRows) {
      for (const row of agentRows) {
        const oid = row.organization_id as string;
        if (!agentNameByOrg[oid]) agentNameByOrg[oid] = row.name as string;
      }
    }
  }

  // Build tenant rows
  const tenants: UsageTenantRow[] = (orgs ?? [])
    .map((org: { id: string }) => {
      const meta = orgMap.get(org.id) ?? { display_name: org.id, slug: "" };
      return {
        organization_id: org.id,
        tenant_name: meta.display_name,
        tenant_slug: meta.slug,
        messages_count: messagesCountMap.get(org.id) ?? 0,
        ai_invocations_count: aiInvCountMap.get(org.id) ?? 0,
        ai_tokens_total: aiTokensMap.get(org.id) ?? 0,
        ai_cost_cents: aiCostMap.get(org.id) ?? 0,
        ai_unpriced_count: aiUnpricedMap.get(org.id) ?? 0,
        conversations_count: convsCountMap.get(org.id) ?? 0,
        agent_name: agentNameByOrg[org.id] ?? null,
      };
    })
    .sort(
      (a: UsageTenantRow, b: UsageTenantRow) =>
        b.ai_cost_cents - a.ai_cost_cents || b.messages_count - a.messages_count,
    );

  // Daily series

  const dateLabels: string[] = [];
  for (let i = 0; i < days; i++) {
    const day = new Date(startDate);
    day.setUTCDate(day.getUTCDate() + i);
    dateLabels.push(day.toISOString().slice(0, 10));
  }

  const series: UsageSeries = {
    messages: dateLabels.map((date) => ({
      date,
      count: msgDayMap.get(date) ?? 0,
    })),
    ai_cost: dateLabels.map((date) => ({
      date,
      cents: aiCostDayMap.get(date) ?? 0,
    })),
    ai_tokens: dateLabels.map((date) => ({
      date,
      tokens: aiTokensDayMap.get(date) ?? 0,
    })),
  };

  // Audit

  void audit({
    action: "platform_admin.usage_viewed",
    actorUserId: adminCtx.user.id,
    actingAsPlatformAdmin: true,
    metadata: { range, tenant_id: tenant_id ?? null },
    requestId,
  });

  return ok<UsageData>(
    {
      range,
      tenants,
      series,
    },
    { requestId },
  );
}
