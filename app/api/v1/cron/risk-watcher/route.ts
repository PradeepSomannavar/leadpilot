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

/** Teto de orgs por invocação — a próxima passada pega o resto. */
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
  // Gravações de estado que falharam. O observador parou de abortar a org na
  // primeira linha ruim e passou a CONTAR a falha — e contagem que ninguém soma …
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

      // O VENCIMENTO RODA NO MESMO TICK, depois da travessia. Se morasse num
      // cron separado, a proposta poderia vencer em silêncio até o outro rodar …
      const v = await venceReativacoes(admin, org, new Date());
      vencidas += v.vencidas;
      falhas += v.falhasDeAtividade;
    } catch (e) {
      // Uma org que falha NÃO derruba as outras. Sem isto, um tenant com dado
      // estranho congelaria o radar de todos os demais — e o sintoma seria …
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
