/** GET /api/v1/reports/activities — what happened in the operation during a period. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import type { PipelineVocabulary } from "@/lib/kanban/types";
import {
  fusoValido,
  janelaDoPeriodo,
  montarRelatorio,
  type NomesConhecidos,
  type RelatorioBruto,
} from "@/lib/reports/atividades";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * The 90-day limit is intentional: `fn_activity_report` builds a daily series
 * and scans the entire window to calculate counts.
 */
const MAX_DAYS = 90;

/**
 * The list limit. This report is NOT the timeline: to see a deal's full history,
 * open the deal; each row links to it.
 */
const ROW_LIMIT = 200;

const querySchema = z.object({
  days: z.coerce.number().int().min(1).max(MAX_DAYS).default(7),
  /**
   * IANA time zone from the reader's browser. Grouping by UTC would move 9 p.m.
   * activity in Brasília to the next day, making the report attribute work to the wrong date.
   */
  tz: z.string().min(1).max(64).default("UTC").refine(fusoValido, {
    message: "Unknown time zone.",
  }),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  // Minimum role `viewer`: this is read-only, and RLS—not the role—limits
  // results by agent. A higher minimum would hide a user's own activities.
  const authz = await requireRole("viewer", { requestId, resource: "reports" });
  if (!authz.ok) return authz.response;
  const { org: activeOrg } = authz;

  const url = new URL(req.url);
  const parsed = querySchema.safeParse({
    days: url.searchParams.get("days") ?? undefined,
    tz: url.searchParams.get("tz") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", "Invalid query.", 422, {
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  const { de, ate: until } = janelaDoPeriodo(parsed.data.days, new Date());

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fn_activity_report", {
    p_org: activeOrg.orgId,
    p_from: de.toISOString(),
    p_to: until.toISOString(),
    p_tz: parsed.data.tz,
    p_limit: ROW_LIMIT,
  });
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const bruto = (data ?? {
    total: 0,
    by_actor: [],
    by_type: [],
    daily: [],
    items: [],
    items_truncated: false,
  }) as unknown as RelatorioBruto;

  const names = await resolveNames(supabase, activeOrg.orgId, bruto);

  // Use the organization's DEFAULT pipeline vocabulary. This report is
  // organization-wide, so it does not belong to a specific pipeline.
  const { data: pipeline } = await supabase
    .from("crm_pipelines")
    .select("vocabulary")
    .eq("organization_id", activeOrg.orgId)
    .eq("is_default", true)
    .maybeSingle();

  const report = montarRelatorio(bruto, {
    nomes: names,
    vocabulary: (pipeline?.vocabulary ?? null) as PipelineVocabulary | null,
  });

  return ok(
    { window: { from: de.toISOString(), to: until.toISOString() }, ...report },
    { requestId },
  );
}

/** ID → name for people and agents. Falls back to `null` instead of failing. */
async function resolveNames(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  bruto: RelatorioBruto,
): Promise<NomesConhecidos> {
  const users: Record<string, string | null> = {};
  const agents: Record<string, string | null> = {};

  const userIds = [...new Set(bruto.by_actor.map((a) => a.user_id).filter(ehId))];
  const agentIds = [...new Set(bruto.by_actor.map((a) => a.agent_id).filter(ehId))];

  // Only organization members get a name, and only the name: no fallback email.
  const userNames = await nomesDosAtendentes(orgId, userIds);
  for (const id of userIds) users[id] = userNames.get(id) ?? null;

  if (agentIds.length > 0) {
    // Use the user client again, and STILL explicitly filter by `organization_id`.
    const { data } = await supabase
      .from("ai_agents")
      .select("id, name")
      .eq("organization_id", orgId)
      .in("id", agentIds);
    for (const a of data ?? []) agents[a.id] = a.name;
  }

  return { usuarios: users, agentes: agents };
}

function ehId(v: string | null): v is string {
  return typeof v === "string" && v.length > 0;
}
