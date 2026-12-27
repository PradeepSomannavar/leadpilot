/** GET/POST /api/v1/cron/risk-watcher — wave 7, part 5 (the cycle). */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { logger } from "@/lib/logger";
import { expireReactivations } from "@/lib/leads/reactivation";
import { observeCrossings } from "@/lib/leads/risk-worker";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorizeCron } from "@/lib/auth/cron-auth";

export const dynamic = "force-dynamic";

/** Cap of orgs per invocation — the next pass picks up the rest. */
const ORG_LIMIT = 50;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();

  const { data: rows, error } = await admin
    .from("crm_leads")
    .select("organization_id")
    .eq("status", "open");
  if (error) {
    logger.error("[risk-watcher] query failed", { error: error.message, requestId });
    return fail("internal_error", "Failed to list organizations.", 500, { requestId });
  }

  const orgs = [
    ...new Set(((rows ?? []) as Array<{ organization_id: string }>).map((r) => r.organization_id)),
  ].slice(0, ORG_LIMIT);

  let crossings = 0;
  let cooledDown = 0;
  let reactivated = 0;
  let failures = 0;
  // State writes that failed. The watcher stopped aborting the org on the
  // first bad row and started COUNTING the failure — and a count nobody adds up …
  let writeFailures = 0;
  let proposals = 0;
  let expired = 0;
  const withError: string[] = [];

  for (const org of orgs) {
    try {
      const r = await observeCrossings(admin, org);
      crossings += r.travessias;
      cooledDown += r.esfriaram;
      reactivated += r.reativaram;
      failures += r.falhasDeAtividade;
      writeFailures += r.falhasDeGravacao;
      proposals += r.propostas;

      // THE EXPIRY RUNS IN THE SAME TICK, after the crossing. If it lived in a
      // separate cron, the proposal could expire in silence until the other one runs …
      const v = await expireReactivations(admin, org, new Date());
      expired += v.vencidas;
      failures += v.falhasDeAtividade;
    } catch (e) {
      // One failing org does NOT take down the others. Without this, a tenant with
      // strange data would freeze everyone else's radar — and the symptom would be …
      withError.push(org);
      logger.error("[risk-watcher] org falhou", {
        organizationId: org,
        error: e instanceof Error ? e.message : String(e),
        requestId,
      });
    }
  }

  if (failures > 0) {
    logger.warn("[risk-watcher] travessias sem linha na timeline", { falhas: failures, requestId });
  }
  if (writeFailures > 0) {
    logger.warn("[risk-watcher] travessias sem estado gravado", { gravacoesFalhas: writeFailures, requestId });
  }

  return ok(
    {
      organizations: orgs.length,
      travessias: crossings,
      esfriaram: cooledDown,
      reativaram: reactivated,
      propostas_criadas: proposals,
      propostas_vencidas: expired,
      atividades_falhas: failures,
      gravacoes_falhas: writeFailures,
      organizations_com_erro: withError.length,
    },
    { requestId },
  );
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
