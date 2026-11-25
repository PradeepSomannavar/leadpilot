/** GET/POST /api/v1/cron/sync-model-catalog — o catálogo que se atualiza sozinho. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { autorizaCron } from "@/lib/auth/cron-auth";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { FONTE_MODELS_DEV, sincronizarModelosNativos } from "@/lib/ai/catalogo/models-dev";
import {
  FONTE_OPENROUTER,
  traduzirCatalogo,
  type ModeloDaOpenRouter,
} from "@/lib/ai/catalogo/openrouter";
import {
  CatalogoSuspeitoError,
  planejarSincronizacao,
  type ModeloExistente,
} from "@/lib/ai/catalogo/sincronizar";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const ENDPOINT_DO_CATALOGO = "https://openrouter.ai/api/v1/models";
const TIMEOUT_MS = 20_000;

export interface ResultadoDaSincronizacao {
  fonte: string;
  recebidos: number;
  gravados: number;
  depreciados: number;
  ressuscitados: number;
}

/**
  * Split from the handler so the test can exercise the RULE without setting up request/auth — the
  * same pattern as `recover-stuck-messages`.
 */
export async function sincronizarCatalogo(
  admin: ReturnType<typeof createAdminClient>,
  buscar: () => Promise<ModeloDaOpenRouter[]>,
): Promise<ResultadoDaSincronizacao> {
  const daOrigem = traduzirCatalogo(await buscar());

  const { data: existentes, error: erroLeitura } = await admin
    .from("ai_models")
    .select("model_id, deprecated_at")
    .eq("source", FONTE_OPENROUTER);
  if (erroLeitura) throw new Error(`catalogo_leitura_falhou: ${erroLeitura.message}`);

  const plano = planejarSincronizacao(daOrigem, (existentes ?? []) as ModeloExistente[]);

  const agora = new Date().toISOString();

  if (plano.paraGravar.length > 0) {
    const { error } = await admin.from("ai_models").upsert(
      plano.paraGravar.map((l) => ({ ...l, synced_at: agora, deprecated_at: null })),
      { onConflict: "provider,model_id" },
    );
    if (error) throw new Error(`catalogo_upsert_falhou: ${error.message}`);
  }

  if (plano.paraDepreciar.length > 0) {
    const { error } = await admin
      .from("ai_models")
      .update({ deprecated_at: agora })
      .eq("source", FONTE_OPENROUTER)
      .in("model_id", plano.paraDepreciar);
    if (error) throw new Error(`catalogo_depreciacao_falhou: ${error.message}`);
  }

  // Resurrection is done by the upsert above (`deprecated_at: null`);
  return {
    fonte: FONTE_OPENROUTER,
    recebidos: daOrigem.length,
    gravados: plano.paraGravar.length,
    depreciados: plano.paraDepreciar.length,
    ressuscitados: plano.paraRessuscitar.length,
  };
}

async function buscarDaOpenRouter(): Promise<ModeloDaOpenRouter[]> {
  const res = await fetch(ENDPOINT_DO_CATALOGO, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`catalogo_origem_status_${res.status}`);
  const json = (await res.json()) as { data?: ModeloDaOpenRouter[] };
  if (!Array.isArray(json.data)) {
    throw new Error("catalogo_origem_shape_inesperado — the response didn't bring `data` as a list");
  }
  return json.data;
}

// This route accepted ONLY the first secret defined (`INTERNAL_CRON_SECRET ||
// INTERNAL_SECRET`), and it was the only one of the cron routes to do that.

async function handler(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) {
    return fail("unauthorized", "cron secret missing or invalid", 401, { requestId });
  }
  try {
    const admin = createAdminClient();
    const [openrouter, nativos] = await Promise.allSettled([
      sincronizarCatalogo(admin, buscarDaOpenRouter),
      sincronizarModelosNativos(admin),
    ]);
    if (nativos.status === "fulfilled") {
      logger.info("[sync-model-catalog] modelos nativos", {
        ...nativos.value,
        request_id: requestId,
      });
      if (nativos.value.gravados > 0) {
        void audit({
          action: "ai_models.synced",
          resourceType: "ai_models",
          requestId,
          bypassedRls: true,
          metadata: nativos.value,
        });
      }
    }
    if (nativos.status === "rejected") {
      void audit({
        action: "ai_models.sync_failed",
        resourceType: "ai_models",
        requestId,
        metadata: { fonte: FONTE_MODELS_DEV, erro: String(nativos.reason).slice(0, 500) },
      });
      throw nativos.reason;
    }
    if (openrouter.status === "rejected") throw openrouter.reason;
    const resultado = { ...openrouter.value, nativos: nativos.value };
    logger.info("[sync-model-catalog] concluído", { ...resultado, request_id: requestId });
    return ok(resultado, { requestId });
  } catch (err) {
    if (err instanceof CatalogoSuspeitoError) {
      // It isn't a server error: the origin answered, and we refused.
      logger.warn("[sync-model-catalog] rodada recusada pelo piso de sanidade", {
        recebidos: err.recebidos,
        conhecidos: err.conhecidos,
        request_id: requestId,
      });
      return ok({ fonte: FONTE_OPENROUTER, recusado: true, motivo: err.message }, { requestId });
    }
    const detalhe = err instanceof Error ? err.message : String(err);
    logger.error("[sync-model-catalog] falhou", { error: detalhe, request_id: requestId });
    return fail("cron_failed", detalhe, 500, { requestId });
  }
}

export const GET = handler;
export const POST = handler;
