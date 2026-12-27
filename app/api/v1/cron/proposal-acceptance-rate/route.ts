import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { logger } from "@/lib/logger";
import { enabledModules, type OptionalModule } from "@/lib/installation/modules";
import { enabledCapabilities } from "@/lib/organization/capabilities";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
const ACCEPTANCE_FLOOR = 0.3;
const MIN_DECISIONS = 5; // below that, 30% of 1 proposal means nothing

export function calculateAcceptanceRate(proposals: readonly { status: string }[]): number | null {
  const decided = proposals.filter((p) => p.status === "aceita" || p.status === "recusada");
  if (decided.length < MIN_DECISIONS) return null;
  const accepted = decided.filter((p) => p.status === "aceita").length;
  return accepted / decided.length;
}

export interface AcceptanceRateResult { organizacoes_avisadas: number }

/** Only the organizations that turned Proposals on enter the feedback-loop run. */
export function organizationsWithProposals(
  orgs: { id: string; settings: unknown }[],
  modules: readonly OptionalModule[],
): string[] {
  return orgs.filter((o) => enabledCapabilities(o.settings, modules).includes("propostas")).map((o) => o.id);
}

async function run(admin: ReturnType<typeof createAdminClient>, requestId: string): Promise<AcceptanceRateResult> {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data: orgs, error: orgsError } = await admin.from("organizations").select("id, settings");
  if (orgsError) throw new Error(`query_orgs_failed: ${orgsError.message}`);

  let notified = 0;
  for (const orgId of organizationsWithProposals(orgs ?? [], await enabledModules(admin))) {
    const org = { id: orgId };
    const { data: proposals, error: proposalsError } = await admin
      .from("crm_proposals")
      .select("status")
      .eq("organization_id", org.id)
      .gte("sent_at", thirtyDaysAgo)
      .not("sent_at", "is", null);
    if (proposalsError) {
      logger.error("[proposal-acceptance-rate] query falhou", { error: proposalsError.message, organization_id: org.id, requestId });
      continue;
    }

    const rate = calculateAcceptanceRate(proposals ?? []);
    if (rate === null || rate >= ACCEPTANCE_FLOOR) continue;

    const { data: existing } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", org.id)
      .eq("kind", "proposal_acceptance_rate_drop")
      .eq("status", "open")
      .maybeSingle();
    if (!existing) {
      const { error: inboxError } = await admin.from("agent_inbox_items").insert({
        organization_id: org.id, kind: "proposal_acceptance_rate_drop", severity: "warn",
        title: "The proposal acceptance rate dropped",
        body: `${Math.round(rate * 100)}% of the proposals decided in the last 30 days were accepted — below the floor of ${Math.round(ACCEPTANCE_FLOOR * 100)}%.`,
      });
      if (inboxError) {
        logger.error("[proposal-acceptance-rate] aviso na Central falhou", { error: inboxError.message, organization_id: org.id, requestId });
        continue;
      }
      notified++;
    }
  }
  return { organizacoes_avisadas: notified };
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  let result: AcceptanceRateResult;
  try {
    result = await run(createAdminClient(), requestId);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    logger.error("[proposal-acceptance-rate] falhou", { error: detail, requestId });
    return fail("internal_error", "Failed to check acceptance rate.", 500, { requestId });
  }

  if (result.organizacoes_avisadas > 0) {
    void audit({
      action: "proposal.acceptance_rate_batch", organizationId: null, bypassedRls: true,
      metadata: result as unknown as Record<string, unknown>, requestId,
    });
  }
  return ok(result, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> { return handle(req); }
export async function POST(req: NextRequest): Promise<Response> { return handle(req); }
