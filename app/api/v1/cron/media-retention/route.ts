/** GET /api/v1/cron/media-retention */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Per call of the function, in each of the two categories. */
const TANDA = 500;
/** Cap of rounds per run: 10 × 500 × 2 = up to 10 thousand files a day. */
const MAX_TANDAS = 10;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  // `expurgadas` is the count of what left the QUEUE (a `deleted` retention
  // row older than 90 days), and it goes into the effect sum because …
  const totals = { vencidas: 0, orfas: 0, expurgadas: 0, tandas: 0 };
  for (let i = 0; i < MAX_TANDAS; i++) {
    const { data, error } = await admin.rpc("fn_enfileirar_midia_vencida" as never, { p_limite: TANDA } as never);
    if (error) {
      logger.error("[media-retention] a função falhou", { request_id: requestId, error: error.message });
      void audit({
        action: "retention.sweep_run",
        organizationId: null,
        bypassedRls: true,
        metadata: { origem: "media-retention", falhou: true, erro: error.message.slice(0, 300), ...totals },
        requestId,
      });
      return fail("internal_error", "media_retention_failed", 500, { requestId });
    }
    // `expurgadas` is the only new field (#1765); the `?? 0` also protects
    // reading an old function in case 0435 hasn't run yet …
    const r = (data ?? {}) as { vencidas?: number; orfas?: number; expurgadas?: number };
    const expired = r.vencidas ?? 0;
    const orphans = r.orfas ?? 0;
    const purged = r.expurgadas ?? 0;
    totals.vencidas += expired;
    totals.orfas += orphans;
    totals.expurgadas += purged;
    totals.tandas += 1;
    // An incomplete round in both categories = nothing left for this run.
    // The purge doesn't go into the loop:
    if (expired < TANDA && orphans < TANDA) break;
  }

  if (totals.vencidas + totals.orfas + totals.expurgadas > 0) {
    logger.info("[media-retention] arquivos enfileirados para remoção", { request_id: requestId, ...totals });
    void audit({
      action: "retention.sweep_run",
      organizationId: null,
      bypassedRls: true,
      metadata: { origem: "media-retention", ...totals },
      requestId,
    });
  }
  return ok(totals, { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  return GET(req);
}
