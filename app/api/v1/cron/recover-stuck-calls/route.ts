/** GET/POST /api/v1/cron/recover-stuck-calls — the call that got stuck "ringing". */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { idleResource } from "@/lib/cron/floor-idle";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Same deadline as `recover-stuck-messages`; far above any real ring. */
export const STUCK_CALL_AFTER_MS = 5 * 60 * 1000;

/** States that only exist BEFORE someone answers. */
export const RINGING_STATUSES = ["starting", "ringing"] as const;

/** Cap per invocation — the next run picks up the rest. */
const SCAN_LIMIT = 500;

export interface RecoverCallsResult {
  scanned: number;
  ended: number;
  organizations: number;
}

/**
  * Split from the HTTP handler so the test can exercise the RULE without setting up
 * request/auth.
 */
export async function recoverStuckCalls(
  admin: ReturnType<typeof createAdminClient>,
  now: Date,
  requestId: string,
): Promise<RecoverCallsResult> {
  const cutoff = new Date(now.getTime() - STUCK_CALL_AFTER_MS).toISOString();

  // Cut by `created_at`, which nobody rewrites. `started_at` from the WaCalls
  // bridge comes from the upstream clock;
  const { data, error } = await admin
    .from("voice_calls")
    .select("id, organization_id")
    .in("status", [...RINGING_STATUSES])
    .lt("created_at", cutoff)
    .limit(SCAN_LIMIT);

  if (error) throw new Error(`query_failed: ${error.message}`);

  const stuck = (data ?? []) as { id: string; organization_id: string }[];
  if (stuck.length === 0) return { scanned: 0, ended: 0, organizations: 0 };

  const byOrg = new Map<string, string[]>();
  for (const c of stuck) byOrg.set(c.organization_id, [...(byOrg.get(c.organization_id) ?? []), c.id]);

  let endedCount = 0;
  let orgCount = 0;

  for (const [orgId, ids] of byOrg) {
    // The status filter on the UPDATE is the atomic claim: if the call was
    // answered (or ended the normal way) between the SELECT and the UPDATE …
    const { data: updated, error: updateError } = await admin
      .from("voice_calls")
      .update({ status: "ended", end_reason: "timeout", ended_at: now.toISOString() })
      .in("id", ids)
      .eq("organization_id", orgId)
      .in("status", [...RINGING_STATUSES])
      .select("id");

    if (updateError) {
      logger.error("[recover-stuck-calls] update falhou", {
        error: updateError.message,
        organization_id: orgId,
        requestId,
      });
      continue;
    }

    const n = (updated ?? []).length;
    if (n === 0) continue;
    endedCount += n;
    orgCount += 1;
    logger.info("[recover-stuck-calls] ligações presas encerradas", {
      organization_id: orgId,
      ended: n,
      requestId,
    });
  }

  return { scanned: stuck.length, ended: endedCount, organizations: orgCount };
}

/**
  * WHAT RUNS AFTER THE IDLE-FLOOR GATE, in file order.
  * `tests/unit/cron-passes-through-portao.test.ts` compares this list with the AST.
 */
const PASSOS_DEPOIS_DO_PORTAO = [
  "let result",
  "try",
  "if (result.ended > 0)",
  "return",
] as const;
void PASSOS_DEPOIS_DO_PORTAO;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  // With no old ringing call there is nothing to end.
  if (await idleResource("ligacao_presa")) return ok({ pulado: "recurso_ocioso" }, { requestId });

  let result: RecoverCallsResult;
  try {
    result = await recoverStuckCalls(createAdminClient(), new Date(), requestId);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    logger.error("[recover-stuck-calls] falhou", { error: detail, requestId });
    return fail("internal_error", "Failed to recover stuck calls.", 500, { requestId });
  }

  // A run that ended nothing is not a mutation and doesn't audit.
  if (result.ended > 0) {
    void audit({
      action: "voice.recover_stuck_run",
      organizationId: null,
      bypassedRls: true,
      metadata: result as unknown as Record<string, unknown>,
      requestId,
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
