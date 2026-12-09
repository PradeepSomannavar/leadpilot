/** THE NEXT OCCURRENCE OF THE REPEATING TASK (#4595) — the sweep. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { applicationPort } from "@/lib/db";
import { logger } from "@/lib/logger";
import { inactiveOrgIds } from "@/lib/organization/operante";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateOccurrences } from "@/lib/tarefas/recorrencia";

export const dynamic = "force-dynamic";

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  try {
    // A stopped organization (suspended, redacted, archived) neither spends nor speaks —
    // its series stays stored and goes back to generating when the org returns.
    const stopped = new Set(await inactiveOrgIds(createAdminClient()));
    const result = await generateOccurrences(applicationPort(), new Date(), stopped);
    if (result.criadas > 0) {
      logger.info("[task-recurrence] ocorrências geradas", {
        ...result,
        orgs_paradas: stopped.size,
        requestId,
      });
    }
    return ok(result, { requestId });
  } catch (error) {
    // A database failure is 500 and shows up in the log: the next run tries again, and
    // the unique index guarantees that trying again doesn't duplicate what was already born.
    logger.error("[task-recurrence] varredura falhou", {
      error: error instanceof Error ? error.message : String(error),
      requestId,
    });
    return fail("internal_error", "Failed to generate the recurring tasks.", 500, { requestId });
  }
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
