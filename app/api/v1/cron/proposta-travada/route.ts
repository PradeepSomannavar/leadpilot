/** GET/POST /api/v1/cron/proposta-travada — D3. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { idleResource } from "@/lib/cron/piso-ocioso";

export const dynamic = "force-dynamic";

export const STUCK_AFTER_MS = 5 * 60 * 1000;
const SCAN_LIMIT = 500;

interface StuckProposal {
  id: string;
  organization_id: string;
  message_id: string | null;
}

export interface RecoverStuckProposalsResult {
  scanned: number;
  revertidas: number;
  organizations: number;
}

export async function recoverStuckProposals(
  admin: ReturnType<typeof createAdminClient>,
  now: Date,
  requestId: string,
): Promise<RecoverStuckProposalsResult> {
  const cutoff = new Date(now.getTime() - STUCK_AFTER_MS).toISOString();

  const { data, error } = await admin
    .from("crm_proposals")
    .select("id, organization_id, message_id")
    .eq("status", "enviando")
    .lt("updated_at", cutoff)
    .limit(SCAN_LIMIT);
  if (error) throw new Error(`query_failed: ${error.message}`);

  const stuck = (data ?? []) as StuckProposal[];
  if (stuck.length === 0) return { scanned: 0, revertidas: 0, organizations: 0 };

  // `queued` (channel with no credential; the agent-engine reschedules through
  // SEND_QUEUED_RETRY_MS) is NOT really stuck — the message is still going out …
  const messageIds = stuck.map((p) => p.message_id).filter((id): id is string => id !== null);
  const statusByMessage = new Map<string, string>();
  if (messageIds.length > 0) {
    const { data: messages, error: messagesError } = await admin.from("messages").select("id, status").in("id", messageIds);
    if (messagesError) throw new Error(`query_messages_failed: ${messagesError.message}`);
    for (const m of (messages ?? []) as Array<{ id: string; status: string }>) statusByMessage.set(m.id, m.status);
  }
  const eligible = stuck.filter((p) => statusByMessage.get(p.message_id ?? "") !== "queued");

  const byOrg = new Map<string, StuckProposal[]>();
  for (const p of eligible) byOrg.set(p.organization_id, [...(byOrg.get(p.organization_id) ?? []), p]);

  let revertidas = 0;
  let orgsNotified = 0;

  for (const [orgId, orgProposals] of byOrg) {
    // `.eq("status", "enviando")` on the UPDATE is the atomic claim: if the message
    // confirmed between the SELECT and the UPDATE, the row is no longer `enviando` and …
    const { data: updated, error: updateError } = await admin
      .from("crm_proposals")
      .update({
        status: "rascunho",
        ultima_falha_envio: `Sending not confirmed within ${STUCK_AFTER_MS / 60000} min — returned to draft by proposta-travada.`,
      })
      .in("id", orgProposals.map((p) => p.id))
      .eq("status", "enviando")
      .select("id");

    if (updateError) {
      logger.error("[proposta-travada] update falhou", { error: updateError.message, organization_id: orgId, requestId });
      continue;
    }
    const n = (updated ?? []).length;
    if (n === 0) continue;
    revertidas += n;
    orgsNotified += 1;

    const { error: inboxErr } = await admin.from("agent_inbox_items").insert({
      organization_id: orgId,
      kind: "proposta_travada",
      severity: "critical",
      title: n === 1 ? "A proposal didn't confirm it was sent" : `${n} proposals didn't confirm they were sent`,
      body:
        `They stayed more than ${STUCK_AFTER_MS / 60000} minutes in sending and went back to draft, with the number kept. Check the WhatsApp connection and resend manually — nothing was resent automatically.`,
      // "proposal" is the key of `REFERENCIAS_DE_AVISO` (lib/ai/inbox-destination.ts)
      // — not the table name.
      ref_kind: "proposal",
      ref_id: orgProposals[0]?.id ?? null,
    });
    if (inboxErr) {
      logger.error("[proposta-travada] aviso na Central falhou", { error: inboxErr.message, organization_id: orgId, requestId });
    }
  }

  return { scanned: stuck.length, revertidas, organizations: orgsNotified };
}

/** The steps that run AFTER the idle-floor gate, in file order. */
const PASSOS_DEPOIS_DO_PORTAO = ["let result", "try", "if (result.revertidas > 0)", "return"] as const;
void PASSOS_DEPOIS_DO_PORTAO;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!authorizeCron(req)) return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });

  // #3694 (credit: @webtecnica): an installation with NO proposal in `enviando`
  // came out empty 117 times out of 117.
  if (await idleResource("propostas")) return ok({ pulado: "recurso_ocioso" }, { requestId });

  let result: RecoverStuckProposalsResult;
  try {
    result = await recoverStuckProposals(createAdminClient(), new Date(), requestId);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    logger.error("[proposta-travada] falhou", { error: detail, requestId });
    return fail("internal_error", "Failed to recover stuck proposals.", 500, { requestId });
  }

  if (result.revertidas > 0) {
    void audit({
      action: "proposal.recovered_from_stuck", organizationId: null, bypassedRls: true,
      metadata: result as unknown as Record<string, unknown>, requestId,
    });
  }
  return ok(result, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> { return handle(req); }
export async function POST(req: NextRequest): Promise<Response> { return handle(req); }
