/** A EMPRESA TEM WHATSAPP? — conferido ANTES da abordagem. */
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


/** Motivo de "Não abordado" de quem não tem WhatsApp. */
export const MOTIVO_SEM_WHATSAPP = "No WhatsApp on this number.";

/** Números consultados por organização por rodada do cron (1 por minuto). */
export const TETO_DE_WHATSAPP_POR_RODADA = 15;
/** Pausa entre duas consultas seguidas: nada de rajada a partir do número do cliente. */
export const PAUSA_ENTRE_CONSULTAS_MS = 2000;

/**
 * Pergunta se o telefone tem WhatsApp. `true`/`false` é resposta; `null` é "não deu
 * para saber" (transporte fora) — e quem chama não grava nada.
 */
export type ConsultaWhatsapp = (telefone: string) => Promise<boolean | null>;

/** O motivo de não abordar, quando o veredito já disse que não há WhatsApp. */
export function motivoSemWhatsapp(data: Pick<Prospect, "whatsapp"> | null | undefined): string | null {
  return data?.whatsapp?.existe === false ? MOTIVO_SEM_WHATSAPP : null;
}

/**
 * A consulta pela sessão de uma conexão CONECTADA da organização cujo canal sabe
 * perguntar (`numeroTemConta`).
 */
export async function consultaPelaConexao(
  db: Pick<pg.PoolClient, "query">,
  org: string,
  canalPreferido: string | null,
): Promise<ConsultaWhatsapp | null> {
  const provedores = provedoresQueConferemNumero();
  if (provedores.length === 0) return null;
  const capazes = (
    await db.query<ChannelSessionRef & { id: string }>(
      "select * from channel_sessions where organization_id=$1 and provider = any($2::text[]) " +
        "and status='WORKING' and archived_at is null order by created_at",
      [org, provedores],
    )
  ).rows;
  const canal = canalPreferido ? capazes.find((c) => c.id === canalPreferido) : capazes[0];
  if (!canal) return null;
  const adapter = getAdapter(canal.provider);
  if (typeof adapter.numeroTemConta !== "function") return null;
  const sessionRef = resolveSessionRef(canal);
  // Exceção do adapter também é "não deu para saber", nunca "não tem".
  return (telefone) =>
    adapter.numeroTemConta!({ organizationId: org, sessionRef, phone: telefone }).catch(() => null);
}

const SQL_PENDENTES =
  "select id, data->>'phone' as phone from prospecting_candidates " +
  "where organization_id=$1 and campaign_id=$2 and status in ('new','queued') and selected is not false " +
  "and nullif(trim(data->>'phone'), '') is not null and data->'whatsapp' is null " +
  "order by created_at, id limit $3";

/**
 * Grava o veredito e, sem WhatsApp, tira a empresa da seleção. Só toca quem ainda
 * não foi tentado (`new`/`queued`) e ainda não tinha veredito:
 */
const SQL_GRAVAR =
  "update prospecting_candidates set " +
  "data = data || jsonb_build_object('whatsapp', $3::jsonb), " +
  "selected = case when $4 then selected else false end, " +
  "status = case when not $4 and status = 'queued' then 'skipped' else status end, " +
  "error = case when not $4 and status = 'queued' then $5 else error end, " +
  "updated_at = now() " +
  "where organization_id=$1 and id=$2 and status in ('new','queued') and data->'whatsapp' is null";

const dormirPadrao = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface ResultadoDaVerificacao {
  verificados: number;
  semWhatsapp: number;
  /** A consulta falhou e a rodada parou (nada foi gravado para aquele número). */
  interrompida: boolean;
}

export async function verificarWhatsappPendentes(
  db: Pick<pg.PoolClient, "query">,
  org: string,
  requestId: string,
  deadline: number,
  campaignId: string,
  teto: number,
  consultar: ConsultaWhatsapp,
  dormir: (ms: number) => Promise<void> = dormirPadrao,
): Promise<ResultadoDaVerificacao> {
  const resultado: ResultadoDaVerificacao = { verificados: 0, semWhatsapp: 0, interrompida: false };
  if (teto <= 0) return resultado;
  const pendentes = (
    await db.query<{ id: string; phone: string }>(SQL_PENDENTES, [org, campaignId, teto])
  ).rows;
  for (let i = 0; i < pendentes.length; i++) {
    if (Date.now() >= deadline) break;
    if (i > 0) await dormir(PAUSA_ENTRE_CONSULTAS_MS);
    const p = pendentes[i]!;
    const existe = await consultar(p.phone);
    if (existe === null) {
      resultado.interrompida = true;
      logger.warn("[prospecting.whatsapp] consulta indisponível; a rodada parou e tenta de novo", {
        organization_id: org,
        campaign_id: campaignId,
        candidate_id: p.id,
      });
      break;
    }
    const veredito: VereditoWhatsapp = { existe, verificado_em: new Date().toISOString() };
    await db.query(SQL_GRAVAR, [org, p.id, JSON.stringify(veredito), existe, MOTIVO_SEM_WHATSAPP]);
    resultado.verificados++;
    if (!existe) resultado.semWhatsapp++;
  }
  // Auditado quando houve EFEITO — nunca rodada vazia. Só contagens: sem telefone.
  if (resultado.verificados > 0) {
    void audit({
      action: "prospecting.whatsapp_checked",
      organizationId: org,
      bypassedRls: true,
      resourceType: "prospecting_campaign",
      resourceId: campaignId,
      requestId,
      metadata: { verificados: resultado.verificados, sem_whatsapp: resultado.semWhatsapp },
    });
  }
  return resultado;
}
