/** GET/POST /api/v1/cron/risk-watcher — wave 7, peça 5 (o ciclo). */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { logger } from "@/lib/logger";
import { venceReativacoes } from "@/lib/leads/reactivation";
import { observaTravessias } from "@/lib/leads/risk-worker";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizaCron } from "@/lib/auth/cron-auth";

export const dynamic = "force-dynamic";

/** Cap of orgs per invocation — the next pass picks up the rest. */
const ORG_LIMIT = 50;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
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

  let travessias = 0;
  let esfriaram = 0;
  let reativaram = 0;
  let falhas = 0;
  // State writes that failed. The watcher stopped aborting the org on the
  // first bad row and started COUNTING the failure — and a count nobody adds up …
  let gravacoesFalhas = 0;
  let propostas = 0;
  let vencidas = 0;
  const comErro: string[] = [];

  for (const org of orgs) {
    try {
      const r = await observaTravessias(admin, org);
      travessias += r.travessias;
      esfriaram += r.esfriaram;
      reativaram += r.reativaram;
      falhas += r.falhasDeAtividade;
      gravacoesFalhas += r.falhasDeGravacao;
      propostas += r.propostas;

      // THE EXPIRY RUNS IN THE SAME TICK, after the crossing. If it lived in a
      // separate cron, the proposal could expire in silence until the other one runs …
      const v = await venceReativacoes(admin, org, new Date());
      vencidas += v.vencidas;
      falhas += v.falhasDeAtividade;
    } catch (e) {
      // One failing org does NOT take down the others. Without this, a tenant with
      // strange data would freeze everyone else's radar — and the symptom would be …
      comErro.push(org);
      logger.error("[risk-watcher] org falhou", {
        organizationId: org,
        error: e instanceof Error ? e.message : String(e),
        requestId,
      });
    }
  }

  if (falhas > 0) {
    logger.warn("[risk-watcher] travessias sem linha na timeline", { falhas, requestId });
  }
  if (gravacoesFalhas > 0) {
    logger.warn("[risk-watcher] travessias sem estado gravado", { gravacoesFalhas, requestId });
  }

  return ok(
    {
      organizations: orgs.length,
      travessias,
      esfriaram,
      reativaram,
      propostas_criadas: propostas,
      propostas_vencidas: vencidas,
      atividades_falhas: falhas,
      gravacoes_falhas: gravacoesFalhas,
      organizations_com_erro: comErro.length,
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
