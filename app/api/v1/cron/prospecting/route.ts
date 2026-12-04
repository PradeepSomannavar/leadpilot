import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { ok, fail } from "@/lib/api/wrappers";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { recursoOcioso } from "@/lib/cron/piso-ocioso";
import { createAdminClient } from "@/lib/supabase/admin";
import { tickProspecting } from "@/lib/prospecting/worker";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** WHAT RUNS AFTER THE IDLE-FLOOR GATE (#3773), in file order. */
const PASSOS_DEPOIS_DO_PORTAO = ["try"] as const;
void PASSOS_DEPOIS_DO_PORTAO;

async function handle(req: NextRequest) {
  const requestId = randomUUID();
  if (!authorizeCron(req))
    return fail("forbidden", "Invalid execution credential.", 403, { requestId });
  // THE IDLE FLOOR (#3731). With no prospecting campaign in the installation — the
  // usual case of whoever never turned the feature on —, the run left the database with the same …
  if (await recursoOcioso("prospeccao")) return ok({ pulado: "recurso_ocioso" }, { requestId });
  try {
    return ok(await tickProspecting(getRequestPool(), createAdminClient()), { requestId });
  } catch (err) {
    // The `catch` had NO PARAMETER: the error object wasn't left out of the log,
    // it was DISCARDED — it didn't exist in any variable.
    const detalhe = err instanceof Error ? err.message : String(err);
    logger.error("[prospecting.cron] tickProspecting lançou", { error: detalhe, requestId });
    // The detail goes in the response, the way routing-worker does it: whoever calls the cron
    // by hand to investigate deserves to read the cause, not a generic phrase.
    return fail("internal_error", detalhe, 500, { requestId });
  }
}
export const GET = handle;
export const POST = handle;
