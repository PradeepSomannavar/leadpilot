/** GET /api/v1/cron/media-retention */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Por chamada da função, em cada uma das duas categorias. */
const TANDA = 500;
/** Teto de tandas por rodada: 10 × 500 × 2 = até 10 mil arquivos por dia. */
const MAX_TANDAS = 10;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  // `expurgadas` é a contagem do que saiu da FILA (linha `deleted` da
  // retenção com mais de 90 dias), e ela entra na soma do efeito porque …
  const total = { vencidas: 0, orfas: 0, expurgadas: 0, tandas: 0 };
  for (let i = 0; i < MAX_TANDAS; i++) {
    const { data, error } = await admin.rpc("fn_enfileirar_midia_vencida" as never, { p_limite: TANDA } as never);
    if (error) {
      logger.error("[media-retention] a função falhou", { request_id: requestId, error: error.message });
      void audit({
        action: "retention.sweep_run",
        organizationId: null,
        bypassedRls: true,
        metadata: { origem: "media-retention", falhou: true, erro: error.message.slice(0, 300), ...total },
        requestId,
      });
      return fail("internal_error", "media_retention_failed", 500, { requestId });
    }
    // `expurgadas` é o único campo novo (#1765); o `?? 0` também protege a
    // leitura de uma função antiga em caso de a 0435 ainda não ter rodado …
    const r = (data ?? {}) as { vencidas?: number; orfas?: number; expurgadas?: number };
    const vencidas = r.vencidas ?? 0;
    const orfas = r.orfas ?? 0;
    const expurgadas = r.expurgadas ?? 0;
    total.vencidas += vencidas;
    total.orfas += orfas;
    total.expurgadas += expurgadas;
    total.tandas += 1;
    // Tanda incompleta nas duas categorias = não sobrou nada para esta rodada.
    // O expurgo não entra no laço:
    if (vencidas < TANDA && orfas < TANDA) break;
  }

  if (total.vencidas + total.orfas + total.expurgadas > 0) {
    logger.info("[media-retention] arquivos enfileirados para remoção", { request_id: requestId, ...total });
    void audit({
      action: "retention.sweep_run",
      organizationId: null,
      bypassedRls: true,
      metadata: { origem: "media-retention", ...total },
      requestId,
    });
  }
  return ok(total, { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  return GET(req);
}
