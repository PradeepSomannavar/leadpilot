/**
 * Daily cron: SENT proposals whose valid_until passed without a decision become
 * EXPIRED and open a notice in Central.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { isoDateInTimeZone } from "@/lib/propostas/data-no-fuso";
import { DEFAULT_TIME_ZONE, isUsableTimeZone } from "@/lib/tempo/fusos";

export const dynamic = "force-dynamic";

interface ProposalToCheck {
  id: string; organization_id: string; lead_id: string; contact_id: string;
  status: string; valid_until: string | null;
}

export function encontrarPropostasVencidas(
  proposals: readonly ProposalToCheck[],
  now: Date,
  timezoneByOrganization: ReadonlyMap<string, string>,
): ProposalToCheck[] {
  return proposals.filter((p) => {
    if (p.status !== "enviada" || p.valid_until === null) return false;
    const timezone = timezoneByOrganization.get(p.organization_id) ?? DEFAULT_TIME_ZONE;
    const today = isoDateInTimeZone(now, timezone);
    return p.valid_until < today;
  });
}

export interface VencimentoResult { vencidas: number }

async function runExpiry(
  admin: ReturnType<typeof createAdminClient>,
  requestId: string,
): Promise<VencimentoResult> {
  const { data: candidates, error: selectError } = await admin
    .from("crm_proposals")
    .select("id, organization_id, lead_id, contact_id, status, valid_until")
    .eq("status", "enviada")
    .not("valid_until", "is", null);
  if (selectError) throw new Error(`query_failed: ${selectError.message}`);

  const orgIds = [...new Set((candidates ?? []).map((p) => p.organization_id))];
  const timezoneByOrganization = new Map<string, string>();
  if (orgIds.length > 0) {
    const { data: orgs } = await admin.from("organizations").select("id, timezone").in("id", orgIds);
    for (const o of (orgs ?? []) as Array<{ id: string; timezone: string | null }>) {
      timezoneByOrganization.set(o.id, isUsableTimeZone(o.timezone));
    }
  }
  const expired = encontrarPropostasVencidas(candidates ?? [], new Date(), timezoneByOrganization);
  if (expired.length === 0) return { vencidas: 0 };

  for (const p of expired) {
    const { error: updateError } = await admin
      .from("crm_proposals")
      .update({ status: "vencida" })
      .eq("organization_id", p.organization_id)
      .eq("id", p.id)
      .eq("status", "enviada"); // atomic claim — if they already decided between the select and here, it doesn't overwrite
    if (updateError) {
      logger.error("[proposal-expiry] update falhou", { error: updateError.message, proposal_id: p.id, requestId });
      continue;
    }

    await emitLeadActivity(admin, {
      organizationId: p.organization_id, leadId: p.lead_id, contactId: p.contact_id,
      type: "proposal_expired", sourceModule: "proposals", sourceId: p.id,
      actor: { type: "api_token", id: "cron:proposal-expiry" },
      reason: "Proposal expired without a decision from the customer",
    });

    // Dedupe: it doesn't open a second notice if one is already open for this proposal.
    const { data: existing } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", p.organization_id)
      .eq("kind", "proposal_expired_notice")
      .eq("ref_id", p.id)
      .eq("status", "open")
      .maybeSingle();
    if (!existing) {
      const { error: inboxErr } = await admin.from("agent_inbox_items").insert({
        organization_id: p.organization_id,
        kind: "proposal_expired_notice",
        severity: "warn",
        title: "A proposal expired without a decision from the customer",
        body: "The validity period has passed and no one marked it accepted or declined. Review the proposal and decide the next steps with the customer.",
        ref_kind: "proposal",
        ref_id: p.id,
      });
      if (inboxErr) {
        logger.error("[proposal-expiry] aviso na Central falhou", { error: inboxErr.message, proposal_id: p.id, requestId });
      }
    }
  }

  return { vencidas: expired.length };
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  let result: VencimentoResult;
  try {
    result = await runExpiry(createAdminClient(), requestId);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    logger.error("[proposal-expiry] falhou", { error: detail, requestId });
    return fail("internal_error", "Failed to expire proposals.", 500, { requestId });
  }

  // A run that expired nothing is NOT a mutation and doesn't audit (CLAUDE.md, same
  // criterion as recover-stuck-messages) — the one that expired something does audit.
  if (result.vencidas > 0) {
    void audit({
      action: "proposal.expired_batch", organizationId: null, bypassedRls: true,
      metadata: result as unknown as Record<string, unknown>, requestId,
    });
  }

  return ok(result, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}
export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
