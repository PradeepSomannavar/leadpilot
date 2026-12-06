/**
  * GET/POST /api/v1/cron/media-leitura-adiada — the description goes back to the deferred
  * photo when the company gains someone to read it.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import {
  isDeferWithoutReaderEnabled,
  hasDescriptionReader,
  CRON_WINDOW_DAYS,
  REOPEN_BATCH_SIZE,
  organizationsWithDeferredReads,
  reopenDeferredRead,
} from "@/lib/messaging/media/leitura-adiada";

export const dynamic = "force-dynamic";

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  let pool: ReturnType<typeof getRequestPool>;
  let organizations: string[];
  try {
    pool = getRequestPool();
    organizations = await organizationsWithDeferredReads(pool);
  } catch (err) {
    const detalhe = err instanceof Error ? err.message : String(err);
    logger.error("[media-leitura-adiada] varredura falhou", { error: detalhe, requestId });
    return fail("internal_error", detalhe, 500, { requestId });
  }

  const lockEnabled = isDeferWithoutReaderEnabled(env.MEDIA_VISION_WITHOUT_READER);
  const perOrganization: Record<string, number> = {};
  let reabertas = 0;
  for (const organizationId of organizations) {
    // A company that fails doesn't hold up the others: the next run tries again.
    try {
      if (lockEnabled && !(await hasDescriptionReader(pool, organizationId))) continue;
      const n = await reopenDeferredRead(pool, organizationId, {
        limite: REOPEN_BATCH_SIZE,
        ...(lockEnabled ? { maxIdadeDias: CRON_WINDOW_DAYS } : {}),
      });
      if (n > 0) {
        perOrganization[organizationId] = n;
        reabertas += n;
      }
    } catch (err) {
      logger.error("[media-leitura-adiada] reabertura falhou", {
        organization_id: organizationId,
        error: err instanceof Error ? err.message : String(err),
        requestId,
      });
    }
  }

  // A run that reopened nothing isn't a mutation and doesn't take an audit line.
  if (reabertas > 0) {
    void audit({
      action: "media.deferred_reading_run",
      organizationId: null,
      bypassedRls: true,
      metadata: { reabertas, por_organizacao: perOrganization },
      requestId,
    });
  }

  return ok({ organizacoes: organizations.length, reabertas }, { requestId });
}

export const GET = handle;
export const POST = handle;
