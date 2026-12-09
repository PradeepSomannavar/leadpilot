/**
 * Closes the signal that originated the whole spec: a proposal promise
 * (Task 1) expires without ANY proposal having been created for that …
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { logger } from "@/lib/logger";
import { enabledModules } from "@/lib/installation/modulos";
import { enabledCapabilities } from "@/lib/organization/capacidades";
import { createAdminClient } from "@/lib/supabase/admin";
import type { TaskSourceKind } from "@/lib/tarefas/vocabulario-de-origem";

export const dynamic = "force-dynamic";
const PROMISED_PROPOSAL: TaskSourceKind = "promised_proposal";

interface PromiseTask {
  id: string; organization_id: string; lead_id: string | null; source_kind: string | null;
  due_date: string | null; status: string; created_at: string;
}
interface MinimalProposal { id: string; organization_id: string; lead_id: string; created_at: string }

export function findPromisesWithoutProposal(
  input: {
    tarefas: readonly PromiseTask[];
    propostas: readonly MinimalProposal[];
    /** Organizations with Proposals on — the others get no notice. */
    orgsLigadas: ReadonlySet<string>;
  },
  now: Date,
): PromiseTask[] {
  return input.tarefas.filter((t) => {
    if (!input.orgsLigadas.has(t.organization_id)) return false;
    if (t.source_kind !== PROMISED_PROPOSAL) return false;
    if (t.status !== "pending") return false;
    if (t.lead_id === null) return false;
    if (t.due_date === null || new Date(t.due_date) >= now) return false;
    const hasProposal = input.propostas.some(
      (p) => p.lead_id === t.lead_id && p.organization_id === t.organization_id && p.created_at >= t.created_at,
    );
    return !hasProposal;
  });
}

export interface PromiseWithoutProposalResult { sinalizadas: number }

async function run(admin: ReturnType<typeof createAdminClient>, requestId: string): Promise<PromiseWithoutProposalResult> {
  const { data: tasks, error: tasksError } = await admin
    .from("crm_tasks")
    .select("id, organization_id, lead_id, source_kind, due_date, status, created_at")
    .eq("source_kind", PROMISED_PROPOSAL)
    .eq("status", "pending");
  if (tasksError) throw new Error(`query_tarefas_failed: ${tasksError.message}`);

  const { data: proposals, error: proposalsError } = await admin
    .from("crm_proposals")
    .select("id, organization_id, lead_id, created_at");
  if (proposalsError) throw new Error(`query_propostas_failed: ${proposalsError.message}`);

  const { data: orgs, error: orgsErr } = await admin.from("organizations").select("id, settings");
  if (orgsErr) throw new Error(`query_orgs_failed: ${orgsErr.message}`);
  const modules = await enabledModules(admin);
  const enabledOrgs = new Set(
    (orgs ?? []).filter((o) => enabledCapabilities(o.settings, modules).includes("propostas")).map((o) => o.id),
  );

  const found = findPromisesWithoutProposal(
    { tarefas: tasks ?? [], propostas: proposals ?? [], orgsLigadas: enabledOrgs },
    new Date(),
  );
  for (const t of found) {
    const { data: existing } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", t.organization_id)
      .eq("kind", "proposal_promised_not_created")
      .eq("ref_id", t.lead_id as string)
      .eq("status", "open")
      .maybeSingle();
    if (!existing) {
      const { error: inboxError } = await admin.from("agent_inbox_items").insert({
        organization_id: t.organization_id, kind: "proposal_promised_not_created", severity: "warn",
        title: "A promised proposal wasn't created",
        body: "A commitment to send a proposal expired and no proposal was created for this deal.",
        ref_kind: "lead", ref_id: t.lead_id,
      });
      if (inboxError) {
        logger.error("[proposal-promised-not-created] aviso na Central falhou", { error: inboxError.message, task_id: t.id, requestId });
      }
    }
  }
  return { sinalizadas: found.length };
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  let result: PromiseWithoutProposalResult;
  try {
    result = await run(createAdminClient(), requestId);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    logger.error("[proposal-promised-not-created] falhou", { error: detail, requestId });
    return fail("internal_error", "Failed to check promised proposals.", 500, { requestId });
  }

  if (result.sinalizadas > 0) {
    void audit({
      action: "proposal.promise_not_created_batch", organizationId: null, bypassedRls: true,
      metadata: result as unknown as Record<string, unknown>, requestId,
    });
  }
  return ok(result, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> { return handle(req); }
export async function POST(req: NextRequest): Promise<Response> { return handle(req); }
