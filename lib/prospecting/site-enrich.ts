import type pg from "pg";

import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { vereditoPuro } from "@/lib/prospecting/site-classify";
import {
  auditarSites,
  INTERVALO_MINIMO_ENTRE_TENTATIVAS_MIN,
  LIMITE_TENTATIVAS,
} from "@/lib/prospecting/site-fetch";

export const TETO_POR_RODADA = 30;

export interface ResumoEnriquecimento {
  enriquecidos: number;
  classes: Record<string, number>;
}

export async function enriquecerSitesPendentes(
  db: Pick<pg.PoolClient, "query">,
  org: string,
  requestId: string,
  deadline: number,
  campaignId?: string,
  limit: number = TETO_POR_RODADA,
): Promise<ResumoEnriquecimento> {
  const empty: ResumoEnriquecimento = { enriquecidos: 0, classes: {} };
  let repairedItems = 0;
  try {
    const withoutSite = vereditoPuro(null, new Date().toISOString());
    if (withoutSite) {
      const repairedItemsLocal = await db.query(
        "update prospecting_candidates set data = data || jsonb_build_object('site', $3::jsonb), " +
          "updated_at = now() where organization_id = $1 " +
          "and ($2::uuid is null or campaign_id = $2::uuid) " +
          "and selected is not false " +
          "and data->'site' is null " +
          "and nullif(trim(data->>'website'), '') is null",
        [org, campaignId ?? null, JSON.stringify(withoutSite)],
      );
      repairedItems = repairedItemsLocal.rowCount ?? 0;
    }
  } catch (error) {
    logger.error("[prospecting.enriquecer-sites] cura de sem-site falhou", {
      organizationId: org,
      error: error instanceof Error ? error.message : String(error),
      requestId,
    });
  }
  let rows: Array<{ id: string; website: string; tentativas: number }>;
  try {
    const resultLocal = await db.query<{ id: string; website: string; tentativas: number }>(
      "select id, data->>'website' as website, " +
        "coalesce(nullif(data->'site'->>'tentativas', '')::int, 0) as tentativas " +
        "from prospecting_candidates " +
        "where organization_id=$1 " +
        "and ($5::uuid is null or campaign_id = $5::uuid) " +
        "and nullif(trim(data->>'website'), '') is not null " +
        "and selected is not false " +
        "and (data->'site' is null or (coalesce((data->'site'->>'provisorio')::boolean, false) " +
        "and coalesce(nullif(data->'site'->>'tentativas', '')::int, 0) < $3 " +
        "and coalesce(nullif(data->'site'->>'verificado_em','')::timestamptz, 'epoch'::timestamptz) <= now() - make_interval(mins => $4))) " +
        "order by created_at limit $2",
      [org, Math.min(Math.max(limit, 0), TETO_POR_RODADA), LIMITE_TENTATIVAS, INTERVALO_MINIMO_ENTRE_TENTATIVAS_MIN, campaignId ?? null],
    );
    rows = resultLocal.rows;
  } catch (error) {
// Enrichment never breaks the tick (fail-open, spec 24).
    logger.error("[prospecting.enriquecer-sites] seleção falhou", {
      organizationId: org,
      error: error instanceof Error ? error.message : String(error),
      requestId,
    });
    return empty;
  }
  const classes: Record<string, number> = {};
  let enrichedItems = 0;
  if (repairedItems > 0) {
    enrichedItems += repairedItems;
    classes["sem-site"] = (classes["sem-site"] ?? 0) + repairedItems;
  }
  if (rows.length === 0 || Date.now() >= deadline) {
    if (enrichedItems > 0) {
      void audit({
        action: "prospecting.site_enriched",
        organizationId: org,
        bypassedRls: true,
        resourceType: "prospecting",
        resourceId: null,
        metadata: { enriquecidos: enrichedItems, classes },
        requestId,
      });
    }
    return { enriquecidos: enrichedItems, classes };
  }

  const nowIso = new Date().toISOString();
  let verdicts: Awaited<ReturnType<typeof auditarSites>>;
  try {
    verdicts = await auditarSites(
      rows.map((r) => r.website),
      nowIso,
      6,
      fetch,
      undefined,
      rows.map((r) => r.tentativas ?? 0),
    );
  } catch (error) {
    logger.error("[prospecting.enriquecer-sites] lote falhou", {
      organizationId: org,
      error: error instanceof Error ? error.message : String(error),
      requestId,
    });
    return empty;
  }
  for (let i = 0; i < rows.length; i++) {
    const verdict = verdicts[i]!;
    try {
      const result = await db.query(
        "update prospecting_candidates set data = data || jsonb_build_object('site', $3::jsonb), " +
          "updated_at = now() where organization_id = $1 and id = $2 " +
          "and (data->'site' is null or coalesce((data->'site'->>'provisorio')::boolean, false))",
        [org, rows[i]!.id, JSON.stringify(verdict)],
      );
      if ((result.rowCount ?? 0) > 0) {
        enrichedItems++;
        classes[verdict.classe] = (classes[verdict.classe] ?? 0) + 1;
      }
    } catch (error) {
      logger.error("[prospecting.enriquecer-sites] candidato falhou, seguindo", {
        organizationId: org,
        error: error instanceof Error ? error.message : String(error),
        requestId,
      });
    }
    if (Date.now() >= deadline) break;
  }

  if (enrichedItems > 0) {
    void audit({
      action: "prospecting.site_enriched",
      organizationId: org,
      bypassedRls: true,
      resourceType: "prospecting",
      resourceId: null,
      metadata: { enriquecidos: enrichedItems, classes },
      requestId,
    });
  }
  return { enriquecidos: enrichedItems, classes };
}
