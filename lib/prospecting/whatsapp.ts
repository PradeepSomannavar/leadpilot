import type pg from "pg";

import { audit } from "@/lib/audit";
import {
  getAdapter,
  provedoresQueConferemNumero,
  resolveSessionRef,
  type ChannelSessionRef,
} from "@/lib/channels";
import { logger } from "@/lib/logger";
import type { Prospect, VereditoWhatsapp } from "./schema";

export type { VereditoWhatsapp };


export const MOTIVO_SEM_WHATSAPP = "No WhatsApp on this number.";

export const TETO_DE_WHATSAPP_POR_RODADA = 15;
export const PAUSA_ENTRE_CONSULTAS_MS = 2000;

export type ConsultaWhatsapp = (phoneLocal: string) => Promise<boolean | null>;

export function motivoSemWhatsapp(data: Pick<Prospect, "whatsapp"> | null | undefined): string | null {
  return data?.whatsapp?.existe === false ? MOTIVO_SEM_WHATSAPP : null;
}

export async function consultaPelaConexao(
  db: Pick<pg.PoolClient, "query">,
  org: string,
  channelPreferred: string | null,
): Promise<ConsultaWhatsapp | null> {
  const providers = provedoresQueConferemNumero();
  if (providers.length === 0) return null;
  const capable = (
    await db.query<ChannelSessionRef & { id: string }>(
      "select * from channel_sessions where organization_id=$1 and provider = any($2::text[]) " +
        "and status='WORKING' and archived_at is null order by created_at",
      [org, providers],
    )
  ).rows;
  const channel = channelPreferred ? capable.find((c) => c.id === channelPreferred) : capable[0];
  if (!channel) return null;
  const adapter = getAdapter(channel.provider);
  if (typeof adapter.numeroTemConta !== "function") return null;
  const sessionRef = resolveSessionRef(channel);
  return (phoneLocal2) =>
    adapter.numeroTemConta!({ organizationId: org, sessionRef, phone: phoneLocal2 }).catch(() => null);
}

const SQL_PENDING_ITEMS =
  "select id, data->>'phone' as phone from prospecting_candidates " +
  "where organization_id=$1 and campaign_id=$2 and status in ('new','queued') and selected is not false " +
  "and nullif(trim(data->>'phone'), '') is not null and data->'whatsapp' is null " +
  "order by created_at, id limit $3";

const SQL_SAVE =
  "update prospecting_candidates set " +
  "data = data || jsonb_build_object('whatsapp', $3::jsonb), " +
  "selected = case when $4 then selected else false end, " +
  "status = case when not $4 and status = 'queued' then 'skipped' else status end, " +
  "error = case when not $4 and status = 'queued' then $5 else error end, " +
  "updated_at = now() " +
  "where organization_id=$1 and id=$2 and status in ('new','queued') and data->'whatsapp' is null";

const sleepDefault = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface ResultadoDaVerificacao {
  verificados: number;
  semWhatsapp: number;
  interrompida: boolean;
}

export async function verificarWhatsappPendentes(
  db: Pick<pg.PoolClient, "query">,
  org: string,
  requestId: string,
  deadline: number,
  campaignId: string,
  limit: number,
  queryLocal: ConsultaWhatsapp,
  sleep: (ms: number) => Promise<void> = sleepDefault,
): Promise<ResultadoDaVerificacao> {
  const result: ResultadoDaVerificacao = { verificados: 0, semWhatsapp: 0, interrompida: false };
  if (limit <= 0) return result;
  const pendingItems = (
    await db.query<{ id: string; phone: string }>(SQL_PENDING_ITEMS, [org, campaignId, limit])
  ).rows;
  for (let i = 0; i < pendingItems.length; i++) {
    if (Date.now() >= deadline) break;
    if (i > 0) await sleep(PAUSA_ENTRE_CONSULTAS_MS);
    const p = pendingItems[i]!;
    const exists = await queryLocal(p.phone);
    if (exists === null) {
      result.interrompida = true;
      logger.warn("[prospecting.whatsapp] consulta indisponível; a rodada parou e tenta de novo", {
        organization_id: org,
        campaign_id: campaignId,
        candidate_id: p.id,
      });
      break;
    }
    const verdict: VereditoWhatsapp = { existe: exists, verificado_em: new Date().toISOString() };
    await db.query(SQL_SAVE, [org, p.id, JSON.stringify(verdict), exists, MOTIVO_SEM_WHATSAPP]);
    result.verificados++;
    if (!exists) result.semWhatsapp++;
  }
  if (result.verificados > 0) {
    void audit({
      action: "prospecting.whatsapp_checked",
      organizationId: org,
      bypassedRls: true,
      resourceType: "prospecting_campaign",
      resourceId: campaignId,
      requestId,
      metadata: { verificados: result.verificados, sem_whatsapp: result.semWhatsapp },
    });
  }
  return result;
}
