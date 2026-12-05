/** GET/POST /api/v1/cron/sync-model-catalog — the self-updating catalog. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { authorizeCron } from "@/lib/auth/cron-auth";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { MODELS_DEV_SOURCE, syncNativeModels } from "@/lib/ai/catalogo/models-dev";
import {
  OPENROUTER_SOURCE,
  translateCatalog,
  type OpenRouterModel,
} from "@/lib/ai/catalogo/openrouter";
import {
  SuspectCatalogError,
  planSync,
  type ExistingModel,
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
  fetchModels: () => Promise<OpenRouterModel[]>,
): Promise<ResultadoDaSincronizacao> {
  const daOrigem = translateCatalog(await fetchModels());

  const { data: existing, error: readError } = await admin
    .from("ai_models")
    .select("model_id, deprecated_at")
    .eq("source", OPENROUTER_SOURCE);
  if (readError) throw new Error(`catalogo_leitura_falhou: ${readError.message}`);

  const plano = planSync(daOrigem, (existing ?? []) as ExistingModel[]);

  const now = new Date().toISOString();

  if (plano.paraGravar.length > 0) {
    const { error } = await admin.from("ai_models").upsert(
      plano.paraGravar.map((l) => ({ ...l, synced_at: now, deprecated_at: null })),
      { onConflict: "provider,model_id" },
    );
    if (error) throw new Error(`catalogo_upsert_falhou: ${error.message}`);
  }

  if (plano.paraDepreciar.length > 0) {
    const { error } = await admin
      .from("ai_models")
      .update({ deprecated_at: now })
      .eq("source", OPENROUTER_SOURCE)
      .in("model_id", plano.paraDepreciar);
    if (error) throw new Error(`catalogo_depreciacao_falhou: ${error.message}`);
  }

  // Resurrection is done by the upsert above (`deprecated_at: null`);
  return {
    fonte: OPENROUTER_SOURCE,
    recebidos: daOrigem.length,
    gravados: plano.paraGravar.length,
    depreciados: plano.paraDepreciar.length,
    ressuscitados: plano.paraRessuscitar.length,
  };
}

async function fetchFromOpenRouter(): Promise<OpenRouterModel[]> {
  const res = await fetch(ENDPOINT_DO_CATALOGO, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`catalogo_origem_status_${res.status}`);
  const json = (await res.json()) as { data?: OpenRouterModel[] };
  if (!Array.isArray(json.data)) {
    throw new Error("catalogo_origem_shape_inesperado — the response didn't bring `data` as a list");
  }
  return json.data;
}

// This route accepted ONLY the first secret defined (`INTERNAL_CRON_SECRET ||
// INTERNAL_SECRET`), and it was the only one of the cron routes to do that.

async function handler(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!authorizeCron(req)) {
    return fail("unauthorized", "cron secret missing or invalid", 401, { requestId });
  }
  try {
    const admin = createAdminClient();
    const [openrouter, nativos] = await Promise.allSettled([
      sincronizarCatalogo(admin, fetchFromOpenRouter),
      syncNativeModels(admin),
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
        metadata: { fonte: MODELS_DEV_SOURCE, erro: String(nativos.reason).slice(0, 500) },
      });
      throw nativos.reason;
    }
    if (openrouter.status === "rejected") throw openrouter.reason;
    const result = { ...openrouter.value, nativos: nativos.value };
    logger.info("[sync-model-catalog] concluído", { ...result, request_id: requestId });
    return ok(result, { requestId });
  } catch (err) {
    if (err instanceof SuspectCatalogError) {
      // It isn't a server error: the origin answered, and we refused.
      logger.warn("[sync-model-catalog] rodada recusada pelo piso de sanidade", {
        recebidos: err.recebidos,
        conhecidos: err.conhecidos,
        request_id: requestId,
      });
      return ok({ fonte: OPENROUTER_SOURCE, recusado: true, motivo: err.message }, { requestId });
    }
    const detalhe = err instanceof Error ? err.message : String(err);
    logger.error("[sync-model-catalog] falhou", { error: detalhe, request_id: requestId });
    return fail("cron_failed", detalhe, 500, { requestId });
  }
}

export const GET = handler;
export const POST = handler;
