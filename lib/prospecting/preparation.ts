import type pg from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { isModuleEnabled } from "@/lib/installation/modules";
import { logger } from "@/lib/logger";
import { defaultOrganizationConfig, type DefaultConfig } from "./config-padrao";
import { organizationPersonalization } from "./customize";
import { generateCandidatePreview } from "./preview-generate";
import { preparationOptions } from "./preparation-options";
import { savePreview, pendingPreview } from "./preview";
import { campaignConfigSchema, type Prospect } from "./schema";
import { enrichPendingSites } from "./site-enrich";
import {
  lookupThroughConnection,
  WHATSAPP_CAP_PER_ROUND,
  verifyPendingWhatsapp,
  type WhatsappLookup,
} from "./whatsapp";

export const PREVIEW_CAP_PER_ROUND = 8;
const PREVIEWS_IN_PARALLEL = 3;
const MAX_FAILURES_BY_ROUND = 3;
const LIMIT_OF_SITES_BY_ROUND = 30;

export interface PreparationSummary {
  whatsapp: number;
  sites: number;
  previas: number;
  pulou: boolean;
}

type CampaignOfPreparation = { id: string; config: unknown; search: ({ niche?: string } & Record<string, unknown>) | null };
type CandidateOfPreparation = {
  id: string;
  data: Prospect;
  status: string;
  selected: boolean | null;
  contact_id: string | null;
};

export interface PreparationDependencies {
  conferirWhatsapp: (admin: SupabaseClient) => Promise<boolean>;
  consultaWhatsapp: typeof lookupThroughConnection;
  dormir?: (ms: number) => Promise<void>;
}
const DEPENDENCIES_DEFAULT: PreparationDependencies = {
  conferirWhatsapp: (admin) => isModuleEnabled(admin, "conferir_whatsapp"),
  consultaWhatsapp: lookupThroughConnection,
};

const keyOfLock = (org: string) => `prospecting:${org}:preparo`;

const SQL_CANDIDATES_TO_PREVIEW =
  "select id, data, status, selected, contact_id from prospecting_candidates " +
  "where organization_id=$1 and campaign_id=$2 " +
  "and selected is not false and status in ('new','queued') " +
  "and data->'previa' is null " +
  "and ((data->'site' is not null and not coalesce((data->'site'->>'provisorio')::boolean, false)) " +
  "or (data->'site' is null and nullif(trim(data->>'website'), '') is null)) " +
  "order by created_at, id limit $3";

const messageOf = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 200);

export async function prepareCandidates(
  pool: pg.Pool,
  admin: SupabaseClient,
  org: string,
  requestId: string,
  deadline: number,
  deps: PreparationDependencies = DEPENDENCIES_DEFAULT,
): Promise<PreparationSummary> {
  const summary: PreparationSummary = { whatsapp: 0, sites: 0, previas: 0, pulou: false };
  const db = await pool.connect();
  let locked = false;
  let errorInUnlock: Error | undefined;
  try {
    locked =
      (
        await db.query<{ locked: boolean }>(
          "select pg_try_advisory_lock(hashtextextended($1,0)) as locked",
          [keyOfLock(org)],
        )
      ).rows[0]?.locked === true;
    if (!locked) {
      summary.pulou = true;
      return summary;
    }
    await work(db, pool, admin, org, requestId, deadline, summary, deps);
  } catch (error) {
    logger.error("[prospecting.preparo] rodada falhou", {
      organization_id: org,
      request_id: requestId,
      error: messageOf(error),
    });
  } finally {
    try {
      if (locked)
        await db.query("select pg_advisory_unlock(hashtextextended($1,0))", [keyOfLock(org)]);
    } catch (unlockErr) {
      errorInUnlock = unlockErr instanceof Error ? unlockErr : new Error(String(unlockErr));
    }
    db.release(errorInUnlock);
  }
  return summary;
}

async function work(
  db: pg.PoolClient,
  pool: pg.Pool,
  admin: SupabaseClient,
  org: string,
  requestId: string,
  deadline: number,
  summaryLocal: PreparationSummary,
  deps: PreparationDependencies,
): Promise<void> {
  if (Date.now() >= deadline) return;
  const campaigns = (
    await db.query<CampaignOfPreparation>(
      "select id, config, search from prospecting_campaigns where organization_id=$1 and status in ('draft','running','paused') and coalesce(config->>'arquivada_em','') = '' order by created_at desc",
      [org],
    )
  ).rows;

  const check = campaigns.length > 0 && (await deps.conferirWhatsapp(admin));
  let remainingOfWhatsapp = check ? WHATSAPP_CAP_PER_ROUND : 0;
  const queries = new Map<string, WhatsappLookup | null>();
  for (const c of campaigns) {
    if (remainingOfWhatsapp <= 0 || Date.now() >= deadline) break;
    try {
      const cfg = campaignConfigSchema.safeParse(c.config);
      const channel = cfg.success ? cfg.data.channel_session_id : null;
      if (!queries.has(channel ?? ""))
        queries.set(channel ?? "", await deps.consultaWhatsapp(db, org, channel));
      const queryLocal = queries.get(channel ?? "");
      if (!queryLocal) continue;
      const r = await verifyPendingWhatsapp(
        db,
        org,
        requestId,
        deadline,
        c.id,
        remainingOfWhatsapp,
        queryLocal,
        deps.dormir,
      );
      summaryLocal.whatsapp += r.verificados;
      remainingOfWhatsapp -= r.verificados;
      if (r.interrompida) break;
    } catch (error) {
      logger.error("[prospecting.preparo] verificação de WhatsApp falhou, seguindo", {
        organization_id: org,
        campaign_id: c.id,
        request_id: requestId,
        error: messageOf(error),
      });
    }
  }

  let remainingOfSites = LIMIT_OF_SITES_BY_ROUND;
  for (const c of campaigns) {
    if (remainingOfSites <= 0 || Date.now() >= deadline) break;
    if (!preparationOptions(c.search).avaliarSite) continue;
    try {
      const r = await enrichPendingSites(db, org, requestId, deadline, c.id, remainingOfSites);
      summaryLocal.sites += r.enriquecidos;
      remainingOfSites -= r.enriquecidos;
    } catch (error) {
      logger.error("[prospecting.preparo] verificação de sites falhou, seguindo", {
        organization_id: org,
        campaign_id: c.id,
        request_id: requestId,
        error: messageOf(error),
      });
    }
  }

  let defaultLocal: DefaultConfig | null | undefined;
  const customization = await organizationPersonalization(db, org);
  let slots = PREVIEW_CAP_PER_ROUND;
  let failures = 0;
  const byCampaign: Record<string, number> = {};

  for (const c of campaigns) {
    if (slots <= 0 || failures >= MAX_FAILURES_BY_ROUND || Date.now() >= deadline) break;
    if (!preparationOptions(c.search).gerarPrevia) continue;
    const cfg = campaignConfigSchema.safeParse(c.config);
    let configOfPreview: unknown = c.config;
    if (!cfg.success || !cfg.data.agent_id) {
      if (defaultLocal === undefined) defaultLocal = await defaultOrganizationConfig(db, org);
      if (!defaultLocal) continue;
      configOfPreview = defaultLocal.config;
    }

    const nowIso = new Date().toISOString();
    const candidates = (
      await db.query<CandidateOfPreparation>(SQL_CANDIDATES_TO_PREVIEW, [org, c.id, slots])
    ).rows
      .filter((x) => pendingPreview(x, nowIso))
      .slice(0, slots);

    for (let i = 0; i < candidates.length; ) {
      if (slots <= 0 || failures >= MAX_FAILURES_BY_ROUND || Date.now() >= deadline) break;
      const batch = candidates.slice(i, i + Math.min(PREVIEWS_IN_PARALLEL, slots));
      i += batch.length;
      slots -= batch.length;
      await Promise.all(
        batch.map(async (x) => {
          try {
            const r = await generateCandidatePreview(
              pool,
              org,
              {
                id: x.id,
                data: x.data,
                status: x.status,
                contact_id: x.contact_id,
                config: configOfPreview,
                search: c.search,
              },
              { personalizacao: customization },
            );
            if (!r.ok) {
              failures++;
              logger.warn("[prospecting.preparo] prévia não saiu, seguindo", {
                organization_id: org,
                campaign_id: c.id,
                candidate_id: x.id,
                motivo: r.motivo,
                detalhe: r.detalhe,
              });
              return;
            }
            await savePreview(db, {
              organizationId: org,
              campaignId: c.id,
              candidateId: x.id,
              previa: r.previa,
            });
            summaryLocal.previas++;
            byCampaign[c.id] = (byCampaign[c.id] ?? 0) + 1;
          } catch (error) {
            failures++;
            logger.warn("[prospecting.preparo] prévia falhou, seguindo", {
              organization_id: org,
              campaign_id: c.id,
              candidate_id: x.id,
              error: messageOf(error),
            });
          }
        }),
      );
    }
  }

  if (summaryLocal.previas > 0) {
    void audit({
      action: "prospecting.previews_generated",
      organizationId: org,
      bypassedRls: true,
      resourceType: "prospecting",
      resourceId: null,
      metadata: {
        geradas: summaryLocal.previas,
        falhas: failures,
        campaign_ids: Object.keys(byCampaign),
        por_campanha: byCampaign,
      },
      requestId,
    });
  }
}
