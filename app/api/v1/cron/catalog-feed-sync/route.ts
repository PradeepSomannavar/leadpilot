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
} from "@/lib/catalog/feed";
import { applyPlan, type FeedDatabase, type UpdateFields, type ProductRow } from "@/lib/catalog/feed-application";
import { NOTICE_REF } from "@/lib/catalog/feed-source";
import { fetchFeedFromUrl } from "@/lib/catalog/feed-remote";
import { organizationCurrency } from "@/lib/catalog/org-currency";
import { idleResource } from "@/lib/cron/floor-idle";
import { isModuleEnabled } from "@/lib/installation/modules";
import { inactiveOrgIds } from "@/lib/organization/operante";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** The cap of sources per tick — one per organization, and this cron isn't a sweeper. */
const MAXIMUM_SOURCES = 200;

/** On the 3rd run in a row without being able to read the feed (6 h), it opens a notice in Central. */
export const FAILURE_LIMIT = 3;


/**
  * What runs AFTER the idle-floor gate, in file order — read by
 * `tests/unit/cron-passes-through-portao.test.ts`.
 */
const PASSOS_DEPOIS_DO_PORTAO = ["try"] as const;
void PASSOS_DEPOIS_DO_PORTAO;

interface FeedSource {
  id: string;
  organization_id: string;
  consecutive_failures: number;
  url: string;
  format: FeedFormat;
  field_mapping: Record<string, string>;
}

interface RawCatalogProductRow {
  id: string;
  external_id: string | null;
  name: string;
  description: string | null;
  price_cents: number;
  photos: string[] | null;
  quantity: number;
  is_active: boolean;
}

export interface SourceResult {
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
export async function syncSources(
  admin: ReturnType<typeof createAdminClient>,
): Promise<SourceResult[] | null> {
  // The MODULE GATE, before reading any source. `null` = off.
  if (!(await isModuleEnabled(admin, "catalogo_por_feed"))) return null;

  const { data: sources, error } = await admin
    .from("catalog_feed_sources")
    .select("id,organization_id,url,format,field_mapping,consecutive_failures")
    .eq("is_active", true)
    .limit(MAXIMUM_SOURCES);
  if (error) throw new Error(`fonte_do_catalogo_leitura_falhou: ${error.message}`);

  const resultados: SourceResult[] = [];
  const sourceList = (sources ?? []) as unknown as FeedSource[];

  // A suspended organization (suspended, redacted or archived) doesn't spend or go out to
  // the internet:
  const suspended = sourceList.length > 0 ? new Set(await inactiveOrgIds(admin)) : new Set<string>();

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
    const summary: SourceResult = {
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

      const leitura = readFeed(remoto.texto, source.format === "csv" ? "csv" : "json");
      if (!leitura.ok) throw new Error(leitura.motivo);

      const { data: existingRows, error: readError } = await admin
        .from("catalog_products")
        .select("id,external_id,name,description,price_cents,photos,quantity,is_active")
        .eq("organization_id", source.organization_id);
      if (readError) throw new Error(readError.message);

      const existing: CatalogProduct[] = ((existingRows ?? []) as unknown as RawCatalogProductRow[])
        .filter((product) => product.external_id !== null)
        .map((product) => ({
          id: product.id,
          id_externo: product.external_id!,
          nome: product.name,
          descricao: product.description,
          preco_cents: product.price_cents,
          fotos: product.photos ?? [],
          quantidade: product.quantity,
          ativo: product.is_active,
        }));

      const plano = planRound(leitura.registros, {
        existentes: existing,
        mapeamento: source.field_mapping ?? {},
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
            .insert({
              id: row.id,
              organization_id: source.organization_id,
              code: row.codigo,
              name: row.nome,
              description: row.descricao,
              price_cents: row.preco_cents,
              currency: row.moeda,
              source: row.origem,
              external_id: row.id_externo,
              is_active: row.ativo,
              ...(row.fotos !== undefined ? { photos: row.fotos } : {}),
              ...(row.quantidade !== undefined ? { quantity: row.quantidade } : {}),
            });
          return insertError ? insertError.message : null;
        },
        atualizar: async (id: string, fields: UpdateFields) => {
          const dbFields: Record<string, unknown> = {};
          if (fields.nome !== undefined) dbFields.name = fields.nome;
          if (fields.descricao !== undefined) dbFields.description = fields.descricao;
          if (fields.preco_cents !== undefined) dbFields.price_cents = fields.preco_cents;
          if (fields.fotos !== undefined) dbFields.photos = fields.fotos;
          if (fields.quantidade !== undefined) dbFields.quantity = fields.quantidade;
          if (fields.ativo !== undefined) dbFields.is_active = fields.ativo;
          const { error: updateError } = await admin
            .from("catalog_products")
            .update(dbFields)
            .eq("id", id)
            .eq("organization_id", source.organization_id);
          return updateError ? updateError.message : null;
        },
        desativar: async (ids: readonly string[]) => {
          const { error: deactivateError } = await admin
            .from("catalog_products")
            .update({ is_active: false })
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
        .update({ last_read_at: new Date().toISOString(), last_summary: summary, consecutive_failures: 0, last_error: null })
        .eq("organization_id", source.organization_id);
      if ((source.consecutive_failures ?? 0) >= FAILURE_LIMIT) await resolveAlert(admin, source);
      resultados.push(summary);
    } catch (caught) {
      // A faulty source doesn't undo the others: it records and moves on.
      const detalhe = caught instanceof Error ? caught.message : String(caught);
      logger.warn("[catalog-feed-sync] fonte falhou", {
        organization_id: source.organization_id,
        erro: detalhe.slice(0, 300),
      });
      const falhou = { ...summary, falhou: detalhe.slice(0, 300) };
      const failures = (source.consecutive_failures ?? 0) + 1;
      const { error: trailError } = await admin
        .from("catalog_feed_sources")
        .update({
          last_read_at: new Date().toISOString(),
          last_summary: falhou,
          consecutive_failures: failures,
          last_error: falhou.falhou,
        })
        .eq("organization_id", source.organization_id);
      if (trailError) {
        logger.error("[catalog-feed-sync] não gravou a falha na fonte", {
          organization_id: source.organization_id,
          erro: trailError.message,
        });
      }
      // At the exact crossing of the limit: one notice per sequence of failures, not one per tick.
      if (failures === FAILURE_LIMIT) await openAlert(admin, source, falhou.falhou);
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
      `The last ${FAILURE_LIMIT} attempts to read the reseller's feed failed, so prices and products may be out of date. Last reason: ${motivo}. Check the address in Products; nothing was deactivated because of the failure, and the warning goes away on its own on the first successful read.`,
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
    const sources = await syncSources(admin);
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
