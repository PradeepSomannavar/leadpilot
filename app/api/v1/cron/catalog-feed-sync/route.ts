/**
  * GET/POST /api/v1/cron/catalog-feed-sync — the reseller's catalog updates
  * on its own (#3587, slice 2).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { authorizeCron } from "@/lib/auth/cron-auth";
import {
  readFeed,
  type FeedFormat,
  planRound,
  type CatalogProduct,
  planSummary,
} from "@/lib/catalogo/feed";
import { applyPlan, type FeedDatabase, type UpdateFields, type ProductRow } from "@/lib/catalogo/feed-aplicacao";
import { NOTICE_REF } from "@/lib/catalogo/fonte-do-feed";
import { fetchFeedFromUrl } from "@/lib/catalogo/feed-remoto";
import { organizationCurrency } from "@/lib/catalogo/moeda-da-org";
import { idleResource } from "@/lib/cron/piso-ocioso";
import { isModuleEnabled } from "@/lib/instalacao/modulos";
import { idsDeOrgsParadas } from "@/lib/organizacao/operante";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** The cap of sources per tick — one per organization, and this cron isn't a sweeper. */
const MAXIMUM_SOURCES = 200;

/** On the 3rd run in a row without being able to read the feed (6 h), it opens a notice in Central. */
export const LIMITE_DE_FALHAS = 3;


/**
  * What runs AFTER the idle-floor gate, in file order — read by
 * `tests/unit/cron-passa-pelo-portao.test.ts`.
 */
const PASSOS_DEPOIS_DO_PORTAO = ["try"] as const;
void PASSOS_DEPOIS_DO_PORTAO;

interface FeedSource {
  id: string;
  organization_id: string;
  falhas_seguidas: number;
  url: string;
  formato: FeedFormat;
  mapeamento: Record<string, string>;
}

export interface ResultadoDaFonte {
  organization_id: string;
  criados: number;
  atualizados: number;
  desativados: number;
  inalterados: number;
  erros: number;
  falhou?: string;
}

/**
  * Split from the handler so the test can exercise the RULE without setting up auth — the same
  * pattern as `sync-model-catalog`/`recover-stuck-messages`.
 */
export async function sincronizarFontes(
  admin: ReturnType<typeof createAdminClient>,
): Promise<ResultadoDaFonte[] | null> {
  // The MODULE GATE, before reading any source. `null` = off.
  if (!(await isModuleEnabled(admin, "catalogo_por_feed"))) return null;

  const { data: sources, error } = await admin
    .from("catalog_feed_sources")
    .select("id,organization_id,url,formato,mapeamento,falhas_seguidas")
    .eq("ativo", true)
    .limit(MAXIMUM_SOURCES);
  if (error) throw new Error(`fonte_do_catalogo_leitura_falhou: ${error.message}`);

  const resultados: ResultadoDaFonte[] = [];
  const sourceList = (sources ?? []) as unknown as FeedSource[];

  // A suspended organization (suspended, redacted or archived) doesn't spend or go out to
  // the internet:
  const suspended = sourceList.length > 0 ? new Set(await idsDeOrgsParadas(admin)) : new Set<string>();

  for (const source of sourceList) {
    if (suspended.has(source.organization_id)) {
      resultados.push({
        organization_id: source.organization_id,
        criados: 0,
        atualizados: 0,
        desativados: 0,
        inalterados: 0,
        erros: 0,
        falhou: "organizacao_parada",
      });
      continue;
    }
    const summary: ResultadoDaFonte = {
      organization_id: source.organization_id,
      criados: 0,
      atualizados: 0,
      desativados: 0,
      inalterados: 0,
      erros: 0,
    };

    try {
      const remoto = await fetchFeedFromUrl(source.url);
      if (!remoto.ok) throw new Error(remoto.motivo);

      const leitura = readFeed(remoto.texto, source.formato === "csv" ? "csv" : "json");
      if (!leitura.ok) throw new Error(leitura.motivo);

      const { data: existingRows, error: readError } = await admin
        .from("catalog_products")
        .select("id,id_externo,nome,descricao,preco_cents,fotos,quantidade,ativo")
        .eq("organization_id", source.organization_id);
      if (readError) throw new Error(readError.message);

      const existing = ((existingRows ?? []) as unknown as CatalogProduct[]).filter(
        (product) => product.id_externo !== null,
      );

      const plano = planRound(leitura.registros, {
        existentes: existing,
        mapeamento: source.mapeamento ?? {},
      });
      // The deactivation lock (a feed with no recognizable item, or more than half offline):
      // nothing is applied and the run is a FAILURE — it counts toward the notice.
      if (plano.recusa) throw new Error(plano.recusa);
      const counts = planSummary(plano);

      const moeda = await organizationCurrency(admin, source.organization_id);

      const store: FeedDatabase = {
        criar: async (row: ProductRow) => {
          // The tenant goes EXPLICITLY in the payload, resolved from the source (not from the plan):
          const { error: insertError } = await admin
            .from("catalog_products")
            .insert({ ...row, organization_id: source.organization_id });
          return insertError ? insertError.message : null;
        },
        atualizar: async (id: string, fields: UpdateFields) => {
          const { error: updateError } = await admin
            .from("catalog_products")
            .update(fields)
            .eq("id", id)
            .eq("organization_id", source.organization_id);
          return updateError ? updateError.message : null;
        },
        desativar: async (ids: readonly string[]) => {
          const { error: deactivateError } = await admin
            .from("catalog_products")
            .update({ ativo: false })
            .in("id", [...ids])
            .eq("organization_id", source.organization_id);
          return deactivateError ? deactivateError.message : null;
        },
      };

      const aplicado = await applyPlan(store, plano, {
        orgId: source.organization_id,
        moeda,
        t: (text) => text,
        requestId: randomUUID(),
      });

      Object.assign(summary, {
        criados: aplicado.criados.length,
        atualizados: aplicado.atualizados.length,
        desativados: aplicado.desativados.length,
        inalterados: counts.inalterados,
        erros: counts.erros + aplicado.falhas.length,
      });

      // The summary is what the operator looks at when the catalog seems stuck.
      await admin
        .from("catalog_feed_sources")
        .update({ ultima_leitura_em: new Date().toISOString(), ultimo_resumo: summary, falhas_seguidas: 0, ultimo_erro: null })
        .eq("organization_id", source.organization_id);
      if ((source.falhas_seguidas ?? 0) >= LIMITE_DE_FALHAS) await resolveAlert(admin, source);
      resultados.push(summary);
    } catch (caught) {
      // A faulty source doesn't undo the others: it records and moves on.
      const detalhe = caught instanceof Error ? caught.message : String(caught);
      logger.warn("[catalog-feed-sync] fonte falhou", {
        organization_id: source.organization_id,
        erro: detalhe.slice(0, 300),
      });
      const falhou = { ...summary, falhou: detalhe.slice(0, 300) };
      const failures = (source.falhas_seguidas ?? 0) + 1;
      const { error: trailError } = await admin
        .from("catalog_feed_sources")
        .update({
          ultima_leitura_em: new Date().toISOString(),
          ultimo_resumo: falhou,
          falhas_seguidas: failures,
          ultimo_erro: falhou.falhou,
        })
        .eq("organization_id", source.organization_id);
      if (trailError) {
        logger.error("[catalog-feed-sync] não gravou a falha na fonte", {
          organization_id: source.organization_id,
          erro: trailError.message,
        });
      }
      // At the exact crossing of the limit: one notice per sequence of failures, not one per tick.
      if (failures === LIMITE_DE_FALHAS) await openAlert(admin, source, falhou.falhou);
      resultados.push(falhou);
    }
  }

  return resultados;
}

async function openAlert(
  admin: ReturnType<typeof createAdminClient>,
  source: FeedSource,
  motivo: string,
): Promise<void> {
  const { error } = await admin.from("agent_inbox_items").insert({
    organization_id: source.organization_id,
    kind: "other",
    severity: "warn",
    status: "open",
    ref_kind: NOTICE_REF,
    ref_id: source.id,
    title: "The feed catalog isn't syncing",
    body:
      `The last ${LIMITE_DE_FALHAS} attempts to read the reseller's feed failed, so prices and products may be out of date. Last reason: ${motivo}. Check the address in Products; nothing was deactivated because of the failure, and the warning goes away on its own on the first successful read.`,
  });
  if (error) {
    logger.error("[catalog-feed-sync] aviso de falha repetida não abriu", {
      organization_id: source.organization_id,
      erro: error.message,
    });
  }
}

async function resolveAlert(admin: ReturnType<typeof createAdminClient>, source: FeedSource): Promise<void> {
  const { error } = await admin
    .from("agent_inbox_items")
    .update({ status: "resolved", resolved_at: new Date().toISOString() })
    .eq("organization_id", source.organization_id)
    .eq("ref_kind", NOTICE_REF)
    .eq("ref_id", source.id)
    .eq("status", "open");
  if (error) {
    logger.warn("[catalog-feed-sync] aviso de falha repetida não foi resolvido", {
      organization_id: source.organization_id,
      erro: error.message,
    });
  }
}

async function handler(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!authorizeCron(req)) {
    return fail("unauthorized", "cron secret missing or invalid", 401, { requestId });
  }

  // ─── THE GATE, BEFORE ANY READ ────────────────────────────────────────────
  // With no active source, this tick makes no request at all to PostgREST.
  if (await idleResource("catalogo_do_feed")) {
    return ok({ pulado: "recurso_ocioso" }, { requestId });
  }

  try {
    const admin = createAdminClient();
    const sources = await sincronizarFontes(admin);
    if (sources === null) return ok({ pulado: "modulo_desligado" }, { requestId });
    const total = sources.reduce(
      (accumulator, source) => ({
        criados: accumulator.criados + source.criados,
        atualizados: accumulator.atualizados + source.atualizados,
        desativados: accumulator.desativados + source.desativados,
        inalterados: accumulator.inalterados + source.inalterados,
        erros: accumulator.erros + source.erros,
      }),
      { criados: 0, atualizados: 0, desativados: 0, inalterados: 0, erros: 0 },
    );

    logger.info("[catalog-feed-sync] concluído", { fontes: sources.length, ...total, request_id: requestId });
    if (total.criados + total.atualizados + total.desativados > 0) {
      void audit({
        action: "catalog_products.synced_from_feed",
        resourceType: "catalog_products",
        requestId,
        bypassedRls: true,
        metadata: { fontes: sources.length, ...total },
      });
    }

    return ok({ fontes: sources }, { requestId });
  } catch (caught) {
    const detalhe = caught instanceof Error ? caught.message : String(caught);
    logger.error("[catalog-feed-sync] falhou", { error: detalhe, request_id: requestId });
    return fail("cron_failed", detalhe, 500, { requestId });
  }
}

export const GET = handler;
export const POST = handler;
