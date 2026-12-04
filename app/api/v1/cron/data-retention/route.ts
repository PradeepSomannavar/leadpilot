/** GET/POST /api/v1/cron/data-retention — issue #261. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import {
  RETENCAO_AUDITORIA_DIAS_PADRAO,
  RETENCAO_AUDITORIA_DIAS_PISO,
  RETENCAO_CANDIDATOS_GOLDEN_DIAS_PADRAO,
  RETENCAO_CANDIDATOS_GOLDEN_DIAS_PISO,
  RETENCAO_CHECKPOINTS_DIAS_PADRAO,
  RETENCAO_CHECKPOINTS_DIAS_PISO,
  RETENCAO_COPIAS_ENVIADAS_DIAS_PADRAO,
  RETENCAO_COPIAS_ENVIADAS_DIAS_PISO,
  RETENCAO_RITMO_DE_ENVIO_DIAS_PADRAO,
  RETENCAO_RITMO_DE_ENVIO_DIAS_PISO,
  RETENCAO_TELEMETRIA_DE_IA_DIAS_PADRAO,
  RETENCAO_TELEMETRIA_DE_IA_DIAS_PISO,
  RETENCAO_AVISO_DE_CASO_DIAS_PADRAO,
  RETENCAO_AVISO_DE_CASO_DIAS_PISO,
  RETENCAO_CONVERSA_DO_CASO_DIAS_PADRAO,
  RETENCAO_CONVERSA_DO_CASO_DIAS_PISO,
  RETENCAO_ESPELHO_AGENDA_DIAS_PADRAO,
  RETENCAO_ESPELHO_AGENDA_DIAS_PISO,
  RETENCAO_FILA_DIAS_PADRAO,
  RETENCAO_FILA_DIAS_PISO,
  RETENCAO_MIDIA_DIAS_PISO,
  RETENCAO_OBSERVACOES_DO_JEV_DIAS_PADRAO,
  RETENCAO_OBSERVACOES_DO_JEV_DIAS_PISO,
  RETENCAO_PASSAGEM_DIAS_PADRAO,
  RETENCAO_PASSAGEM_DIAS_PISO,
  RETENCAO_PROSPECCAO_DIAS_PADRAO,
  RETENCAO_PROSPECCAO_DIAS_PISO,
  RETENCAO_RASCUNHO_DIAS_PADRAO,
  RETENCAO_RASCUNHO_DIAS_PISO,
  interpretarRetencao,
} from "@/lib/retencao/politica";
import {
  varrerRedacoesIncompletas,
  type ClienteDaCascata,
  type ResultadoDaVarredura,
} from "@/lib/lgpd/cascata";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * Rows per transaction. Small enough that users don't feel the lock,
 * large enough to drain a years-old backlog in …
 */
export const TAMANHO_DO_LOTE = 1000;

/**
 * Maximum batches PER TABLE per invocation. Without this, the first run on an old
 * installation would try to delete everything at once and hold the connection …
 */
export const MAX_LOTES = 20;

export interface ResultadoDaRetencao {
  jobs_apagados: number;
  auditoria_apagada: number;
  lotes_fila: number;
  lotes_auditoria: number;
  /** The last batch was full and the cap was reached: work remains for tomorrow. */
  fila_tem_resto: boolean;
  auditoria_tem_resto: boolean;
  /** Google OAuth nonces that have already been consumed (migration 0190). */
  nonces_apagados: number;
  /** Connected calendar mirror — expiring cache (migration 0187). */
  espelho_apagado: number;
  lotes_espelho: number;
  espelho_tem_resto: boolean;
  /** The team's conversation with AI about a case (migration 0281). */
  conversa_do_caso_apagada: number;
  lotes_conversa_do_caso: number;
  conversa_do_caso_tem_resto: boolean;
  /** Record of a customer-service handoff to a person (migration 0291). */
  passagens_apagadas: number;
  lotes_passagens: number;
  passagens_tem_resto: boolean;
  /** Delivery record for a case alert in the team's WhatsApp (0292). */
  avisos_de_caso_apagados: number;
  lotes_avisos_de_caso: number;
  avisos_de_caso_tem_resto: boolean;
  /** Delivery record for an appointment alert in the owner's WhatsApp (0753). */
  avisos_de_agendamento_apagados: number;
  lotes_avisos_de_agendamento: number;
  avisos_de_agendamento_tem_resto: boolean;
  /** Expired native prospecting candidate (migration 0408, issue #1313). */
  prospeccao_apagada: number;
  lotes_prospeccao: number;
  prospeccao_tem_resto: boolean;
  /** Expired Jev observation — labels only, no customer text (migration 0421). */
  observacoes_do_jev_apagadas: number;
  lotes_observacoes_do_jev: number;
  observacoes_do_jev_tem_resto: boolean;
  /** Expired integration-suggested draft (migration 0419, issue #1686). */
  rascunhos_apagados: number;
  lotes_rascunhos: number;
  rascunhos_tem_resto: boolean;
  retencao_rascunho_dias: number;
  /** Expired golden-set candidate — label only, no customer text (0428). */
  candidatos_do_golden_apagados: number;
  lotes_candidatos_do_golden: number;
  candidatos_do_golden_tem_resto: boolean;
  /**
   * Expired message MEDIA queued for removal (migration 0557,
   * issue #1534) — `expired + orphaned` from `fn_enfileirar_midia_vencida`, the same …
   */
  midia_enfileirada: number;
  /** The `deleted` row from the MEDIA QUEUE purged this run (0435/#1765). */
  midia_expurgada: number;
  lotes_midia: number;
  midia_tem_resto: boolean;
  /**
   * The media's 30-day floor, reported as a number. Unlike its counterparts,
   * media retention is PER ORGANIZATION (`organizations.media_retention_days`) and …
   */
  retencao_midia_dias: number;
  /** Expired AI telemetry — llm_calls, metrics, skill_activations, ai_router_decisions (0587). */
  telemetria_de_ia_apagada: number;
  lotes_telemetria_de_ia: number;
  telemetria_de_ia_tem_resto: boolean;
  retencao_telemetria_de_ia_dias: number;
  /** Expired send pacing — pacing_ledger, except the latest row for each number (0587). */
  ritmo_de_envio_apagado: number;
  lotes_ritmo_de_envio: number;
  ritmo_de_envio_tem_resto: boolean;
  retencao_ritmo_de_envio_dias: number;
  /** Expired sent copies — outbound_copies, excluding the anti-repeat window (0587). */
  copias_enviadas_apagadas: number;
  lotes_copias_enviadas: number;
  copias_enviadas_tem_resto: boolean;
  retencao_copias_enviadas_dias: number;
  /** Superseded checkpoints — never the latest at the boundary or one for a live job (0587). */
  checkpoints_apagados: number;
  lotes_checkpoints: number;
  checkpoints_tem_resto: boolean;
  retencao_checkpoints_dias: number;
  /**
   * Expired turn trace (migration 9021, issue #3201) — one row per
   * agent execution, and the highest-volume purge of the run after telemetry.
   */
  tracos_apagados: number;
  lotes_tracos: number;
  tracos_tem_resto: boolean;
  retencao_traco_dias: number;
  retencao_fila_dias: number;
  retencao_auditoria_dias: number;
  retencao_espelho_dias: number;
  retencao_conversa_do_caso_dias: number;
  retencao_passagem_dias: number;
  retencao_aviso_de_caso_dias: number;
  retencao_prospeccao_dias: number;
  retencao_observacoes_do_jev_dias: number;
  retencao_candidatos_do_golden_dias: number;
  /** Configuration warnings — never silently absent when there are any. */
  avisos: string[];
  /** Drains that FAILED this run, one per line (`"fn_x: reason"`). */
  falhas: string[];
}

/** Only the surface this cron uses — the test injects an implementation. */
export interface PodaDb {
  rpc(
    name:
      | "fn_podar_fila_de_jobs"
      | "fn_expurgar_auditoria_vencida"
      | "fn_expurgar_espelho_da_agenda"
      | "fn_expurgar_nonces_de_oauth"
      | "fn_expurgar_conversa_do_caso_vencida"
      | "fn_expurgar_passagens_vencidas"
      | "fn_expurgar_avisos_de_caso_vencidos"
      | "fn_expurgar_avisos_de_agendamento_vencidos"
      | "fn_expurgar_prospeccao_vencida"
      | "fn_expurgar_observacoes_do_jev"
      | "fn_expurgar_candidatos_do_golden"
      | "fn_expurgar_telemetria_de_ia_vencida"
      | "fn_expurgar_ritmo_de_envio_vencido"
      | "fn_expurgar_copias_enviadas_vencidas"
      | "fn_expurgar_checkpoints_superados"
      | "fn_expurgar_traco_do_turno_vencido",
    args: { p_retencao_dias: number; p_limite: number },
  ): Promise<{ data: number | null; error: { message: string } | null }>;
  /** The TWELFTH purge (migration 0557, issue #1534): media retention. */
  enfileirarMidia(
    batch: number,
  ): Promise<{ data: RetornoDaFilaDeMidia | null; error: { message: string } | null }>;
  /**
   * The TENTH purge is the only one that isn't `security definer`: table 0419 never
   * had a purge function, so deletion (`expires_at` older than the cutoff) …
   */
  apagarRascunhos(
    expiredBefore: string,
    batch: number,
  ): Promise<{ data: number | null; error: { message: string } | null }>;
}

/** A drain interrupted MIDWAY carries its partial result (suggestion 1 from #2645). */
class DrainInterrupted<T> extends Error {
  constructor(
    message: string,
    readonly partial: T,
  ) {
    super(message);
    this.name = "DrenoInterrompido";
  }
}

async function drenar(
  db: PodaDb,
  nome:
    | "fn_podar_fila_de_jobs"
    | "fn_expurgar_auditoria_vencida"
    | "fn_expurgar_espelho_da_agenda"
    | "fn_expurgar_nonces_de_oauth"
    | "fn_expurgar_conversa_do_caso_vencida"
    | "fn_expurgar_passagens_vencidas"
    | "fn_expurgar_avisos_de_caso_vencidos"
    | "fn_expurgar_avisos_de_agendamento_vencidos"
    | "fn_expurgar_prospeccao_vencida"
    | "fn_expurgar_observacoes_do_jev"
    | "fn_expurgar_candidatos_do_golden"
    | "fn_expurgar_telemetria_de_ia_vencida"
    | "fn_expurgar_ritmo_de_envio_vencido"
    | "fn_expurgar_copias_enviadas_vencidas"
    | "fn_expurgar_checkpoints_superados"
    | "fn_expurgar_traco_do_turno_vencido",
  dias: number,
): Promise<{ apagadas: number; lotes: number; temResto: boolean }> {
  let deleted = 0;
  let batches = 0;
  for (let i = 0; i < MAX_LOTES; i += 1) {
    const { data, error } = await db.rpc(nome, {
      p_retencao_dias: dias,
      p_limite: TAMANHO_DO_LOTE,
    });
    if (error) {
      throw new DrainInterrupted(`${nome}: ${error.message}`, { apagadas: deleted, lotes: batches, temResto: false });
    }
    const n = data ?? 0;
    batches += 1;
    deleted += n;
    // Incomplete batch = we've reached the oldest edge. Stop without spending another
    // database round-trip just to get zero.
    if (n < TAMANHO_DO_LOTE) return { apagadas: deleted, lotes: batches, temResto: false };
  }
  return { apagadas: deleted, lotes: batches, temResto: true };
}

/** The tenth purge (issue #1686): an integration-suggested draft that has expired. */
async function drainDrafts(
  db: PodaDb,
  days: number,
): Promise<{ apagadas: number; lotes: number; temResto: boolean }> {
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
  let deleted = 0;
  let batches = 0;
  for (let i = 0; i < MAX_LOTES; i += 1) {
    const { data, error } = await db.apagarRascunhos(cutoff, TAMANHO_DO_LOTE);
    if (error) {
      throw new DrainInterrupted(`conversation_drafts: ${error.message}`, {
        apagadas: deleted,
        lotes: batches,
        temResto: false,
      });
    }
    const n = data ?? 0;
    batches += 1;
    deleted += n;
    if (n < TAMANHO_DO_LOTE) return { apagadas: deleted, lotes: batches, temResto: false };
  }
  return { apagadas: deleted, lotes: batches, temResto: true };
}

/** The JSONB return value of `fn_enfileirar_midia_vencida` (0432/0557). */
export interface RetornoDaFilaDeMidia {
  vencidas?: number;
  orfas?: number;
  expurgadas?: number;
}

/** The twelfth purge (migration 0557, issue #1534): media retention. */
async function drainMedia(
  db: PodaDb,
): Promise<{ enfileirada: number; expurgada: number; lotes: number; temResto: boolean }> {
  let queued = 0;
  let purged = 0;
  let batches = 0;
  for (let i = 0; i < MAX_LOTES; i += 1) {
    const { data, error } = await db.enfileirarMidia(TAMANHO_DO_LOTE);
    if (error) {
      throw new DrainInterrupted(`fn_enfileirar_midia_vencida: ${error.message}`, {
        enfileirada: queued,
        expurgada: purged,
        lotes: batches,
        temResto: false,
      });
    }
    const r = (typeof data === "object" && data !== null ? data : {}) as RetornoDaFilaDeMidia;
    const expired = r.vencidas ?? 0;
    const orphaned = r.orfas ?? 0;
    purged += r.expurgadas ?? 0;
    queued += expired + orphaned;
    batches += 1;
    // Consider both categories, as in the `media-retention` cron:
    // `expired` is drained but `orphaned` is still at the cap = more work remains.
    if (expired < TAMANHO_DO_LOTE && orphaned < TAMANHO_DO_LOTE) {
      return { enfileirada: queued, expurgada: purged, lotes: batches, temResto: false };
    }
  }
  return { enfileirada: queued, expurgada: purged, lotes: batches, temResto: true };
}

/** Each drain fails INDEPENDENTLY (issue #2508). */
async function executarDreno<T>(
  failures: string[],
  name: string,
  task: () => Promise<T>,
  onFailure: T,
): Promise<T> {
  try {
    return await task();
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    // The name is added ONCE: each of the three tasks already prefixes its own message
    // (`fn_x: reason`), and the prefix here duplicated it (`fn_x: fn_x: reason`).
    const named = detail.startsWith(name) ? detail : `${name}: ${detail}`;
    // Same cap as the old total-failure path (300 characters): a database failure
    // fits in a warning, and a provider message can be huge.
    failures.push(named.slice(0, 300));
    // Partial results from batches that ALREADY succeeded go into the report (suggestion 1 from
    // #2645):
    if (err instanceof DrainInterrupted) return err.partial as T;
    return onFailure;
  }
}

/**
 * Kept separate from the HTTP handler so tests can exercise the RULE (batch loop,
 * cap, stop on incomplete batch) without building a request/auth — same design as …
 */
export async function podarHistorico(
  db: PodaDb,
  environment: {
    JOB_QUEUE_RETENTION_DAYS?: string;
    AUDIT_LOG_RETENTION_DAYS?: string;
    CALENDAR_MIRROR_RETENTION_DAYS?: string;
    CASE_CHAT_RETENTION_DAYS?: string;
    PASSAGEM_RETENTION_DAYS?: string;
    CASE_ALERT_RETENTION_DAYS?: string;
    PROSPECCAO_RETENTION_DAYS?: string;
    JEV_OBSERVACOES_RETENTION_DAYS?: string;
    DRAFT_RETENTION_DAYS?: string;
    GOLDEN_CANDIDATES_RETENTION_DAYS?: string;
    AI_TELEMETRY_RETENTION_DAYS?: string;
    PACING_LEDGER_RETENTION_DAYS?: string;
    OUTBOUND_COPIES_RETENTION_DAYS?: string;
    LEAD_CHECKPOINT_RETENTION_DAYS?: string;
  },
): Promise<ResultadoDaRetencao> {
  const queue = interpretarRetencao(environment.JOB_QUEUE_RETENTION_DAYS, {
    chave: "JOB_QUEUE_RETENTION_DAYS",
    padrao: RETENCAO_FILA_DIAS_PADRAO,
    piso: RETENCAO_FILA_DIAS_PISO,
  });
  const auditRetention = interpretarRetencao(environment.AUDIT_LOG_RETENTION_DAYS, {
    chave: "AUDIT_LOG_RETENTION_DAYS",
    padrao: RETENCAO_AUDITORIA_DIAS_PADRAO,
    piso: RETENCAO_AUDITORIA_DIAS_PISO,
  });

  const mirrorRetention = interpretarRetencao(environment.CALENDAR_MIRROR_RETENTION_DAYS, {
    chave: "CALENDAR_MIRROR_RETENTION_DAYS",
    padrao: RETENCAO_ESPELHO_AGENDA_DIAS_PADRAO,
    piso: RETENCAO_ESPELHO_AGENDA_DIAS_PISO,
  });

  const caseConversation = interpretarRetencao(environment.CASE_CHAT_RETENTION_DAYS, {
    chave: "CASE_CHAT_RETENTION_DAYS",
    padrao: RETENCAO_CONVERSA_DO_CASO_DIAS_PADRAO,
    piso: RETENCAO_CONVERSA_DO_CASO_DIAS_PISO,
  });

  const handoff = interpretarRetencao(environment.PASSAGEM_RETENTION_DAYS, {
    chave: "PASSAGEM_RETENTION_DAYS",
    padrao: RETENCAO_PASSAGEM_DIAS_PADRAO,
    piso: RETENCAO_PASSAGEM_DIAS_PISO,
  });

  const caseAlert = interpretarRetencao(environment.CASE_ALERT_RETENTION_DAYS, {
    chave: "CASE_ALERT_RETENTION_DAYS",
    padrao: RETENCAO_AVISO_DE_CASO_DIAS_PADRAO,
    piso: RETENCAO_AVISO_DE_CASO_DIAS_PISO,
  });

  const prospecting = interpretarRetencao(environment.PROSPECCAO_RETENTION_DAYS, {
    chave: "PROSPECCAO_RETENTION_DAYS",
    padrao: RETENCAO_PROSPECCAO_DIAS_PADRAO,
    piso: RETENCAO_PROSPECCAO_DIAS_PISO,
  });

  const jevObservations = interpretarRetencao(environment.JEV_OBSERVACOES_RETENTION_DAYS, {
    chave: "JEV_OBSERVACOES_RETENTION_DAYS",
    padrao: RETENCAO_OBSERVACOES_DO_JEV_DIAS_PADRAO,
    piso: RETENCAO_OBSERVACOES_DO_JEV_DIAS_PISO,
  });

  const draft = interpretarRetencao(environment.DRAFT_RETENTION_DAYS, {
    chave: "DRAFT_RETENTION_DAYS",
    padrao: RETENCAO_RASCUNHO_DIAS_PADRAO,
    piso: RETENCAO_RASCUNHO_DIAS_PISO,
  });

  const goldenCandidates = interpretarRetencao(environment.GOLDEN_CANDIDATES_RETENTION_DAYS, {
    chave: "GOLDEN_CANDIDATES_RETENTION_DAYS",
    padrao: RETENCAO_CANDIDATOS_GOLDEN_DIAS_PADRAO,
    piso: RETENCAO_CANDIDATOS_GOLDEN_DIAS_PISO,
  });

  const telemetriaDeIa = interpretarRetencao(environment.AI_TELEMETRY_RETENTION_DAYS, {
    chave: "AI_TELEMETRY_RETENTION_DAYS",
    padrao: RETENCAO_TELEMETRIA_DE_IA_DIAS_PADRAO,
    piso: RETENCAO_TELEMETRIA_DE_IA_DIAS_PISO,
  });

  const sendPacing = interpretarRetencao(environment.PACING_LEDGER_RETENTION_DAYS, {
    chave: "PACING_LEDGER_RETENTION_DAYS",
    padrao: RETENCAO_RITMO_DE_ENVIO_DIAS_PADRAO,
    piso: RETENCAO_RITMO_DE_ENVIO_DIAS_PISO,
  });

  const sentCopies = interpretarRetencao(environment.OUTBOUND_COPIES_RETENTION_DAYS, {
    chave: "OUTBOUND_COPIES_RETENTION_DAYS",
    padrao: RETENCAO_COPIAS_ENVIADAS_DIAS_PADRAO,
    piso: RETENCAO_COPIAS_ENVIADAS_DIAS_PISO,
  });

  const checkpoints = interpretarRetencao(environment.LEAD_CHECKPOINT_RETENTION_DAYS, {
    chave: "LEAD_CHECKPOINT_RETENTION_DAYS",
    padrao: RETENCAO_CHECKPOINTS_DIAS_PADRAO,
    piso: RETENCAO_CHECKPOINTS_DIAS_PISO,
  });

  // Failures from this run, one per drain (see `executarDreno`): the run
  // continues, and each is reported by NAME.
  const falhas: string[] = [];
  const zeroed = { apagadas: 0, lotes: 0, temResto: false };

  const jobs = await executarDreno(falhas, "fn_podar_fila_de_jobs", () => drenar(db, "fn_podar_fila_de_jobs", queue.dias), zeroed);
  const rows = await executarDreno(falhas, "fn_expurgar_auditoria_vencida", () => drenar(db, "fn_expurgar_auditoria_vencida", auditRetention.dias), zeroed);
  const events = await executarDreno(falhas, "fn_expurgar_espelho_da_agenda", () => drenar(db, "fn_expurgar_espelho_da_agenda", mirrorRetention.dias), zeroed);
  // Fourth purge: already-consumed OAuth nonces. `state` lasts ten minutes,
  // so one day is a generous margin — without this line, the table …
  const nonces = await executarDreno(falhas, "fn_expurgar_nonces_de_oauth", () => drenar(db, "fn_expurgar_nonces_de_oauth", 1), zeroed);
  // Fifth purge: the team's AI conversation about a case (migration 0281).
  // The 90-day floor lives in the function BODY;
  const conversations = await executarDreno(falhas, "fn_expurgar_conversa_do_caso_vencida", () => drenar(db, "fn_expurgar_conversa_do_caso_vencida", caseConversation.dias), zeroed);
  // Sixth purge: the record of handing customer service to a person (0291).
  const handoffs = await executarDreno(falhas, "fn_expurgar_passagens_vencidas", () => drenar(db, "fn_expurgar_passagens_vencidas", handoff.dias), zeroed);
  // Seventh purge: the delivery record for a case alert in the team's WhatsApp
  // (0292). The 30-day floor lives in the function BODY, as above.
  const caseAlerts = await executarDreno(falhas, "fn_expurgar_avisos_de_caso_vencidos", () => drenar(db, "fn_expurgar_avisos_de_caso_vencidos", caseAlert.dias), zeroed);
  // The appointment alert (0753) raises the same weeks-long question about the
  // same channel, so it uses the SAME knob and floor as the case alert …
  const appointmentAlerts = await executarDreno(falhas, "fn_expurgar_avisos_de_agendamento_vencidos", () => drenar(db, "fn_expurgar_avisos_de_agendamento_vencidos", caseAlert.dias), zeroed);
  // Eighth purge: the expired native prospecting candidate (migration 0408,
  // issue #1313).
  const prospectingDrained = await executarDreno(falhas, "fn_expurgar_prospeccao_vencida", () => drenar(db, "fn_expurgar_prospeccao_vencida", prospecting.dias), zeroed);
  // Ninth purge: Jev observations (0421). Default 90 / floor 30, the agreement window
  // shown on the card — the floor lives in the function BODY.
  const observationsDrained = await executarDreno(falhas, "fn_expurgar_observacoes_do_jev", () => drenar(db, "fn_expurgar_observacoes_do_jev", jevObservations.dias), zeroed);
  // Tenth purge: the integration-suggested draft that has EXPIRED (migration 0419,
  // issue #1686).
  const draftsDrained = await executarDreno(falhas, "conversation_drafts", () => drainDrafts(db, draft.dias), zeroed);
  // Eleventh purge: the golden-set candidate (0428, issue #1695).
  const candidatesDrained = await executarDreno(falhas, "fn_expurgar_candidatos_do_golden", () => drenar(db, "fn_expurgar_candidatos_do_golden", goldenCandidates.dias), zeroed);
  // Twelfth purge (migration 0557, issue #1534): MEDIA retention, which the
  // UI promised but nothing actually enforced.
  const mediaDrained = await executarDreno(falhas, "fn_enfileirar_midia_vencida", () => drainMedia(db), { enfileirada: 0, expurgada: 0, lotes: 0, temResto: false });
  // Thirteenth through sixteenth purges: the append-only AI tables (0587).
  const telemetryDrained = await executarDreno(falhas, "fn_expurgar_telemetria_de_ia_vencida", () => drenar(db, "fn_expurgar_telemetria_de_ia_vencida", telemetriaDeIa.dias), zeroed);
  // Turn trace (migration 9021, issue #3201): the table migration 0721 began
  // populating once per agent execution, but no purge handled it. …
  const tracesDrained = await executarDreno(falhas, "fn_expurgar_traco_do_turno_vencido", () => drenar(db, "fn_expurgar_traco_do_turno_vencido", telemetriaDeIa.dias), zeroed);
  const pacingDrained = await executarDreno(falhas, "fn_expurgar_ritmo_de_envio_vencido", () => drenar(db, "fn_expurgar_ritmo_de_envio_vencido", sendPacing.dias), zeroed);
  const copiesDrained = await executarDreno(falhas, "fn_expurgar_copias_enviadas_vencidas", () => drenar(db, "fn_expurgar_copias_enviadas_vencidas", sentCopies.dias), zeroed);
  const checkpointsDrained = await executarDreno(falhas, "fn_expurgar_checkpoints_superados", () => drenar(db, "fn_expurgar_checkpoints_superados", checkpoints.dias), zeroed);

  return {
    jobs_apagados: jobs.apagadas,
    auditoria_apagada: rows.apagadas,
    espelho_apagado: events.apagadas,
    nonces_apagados: nonces.apagadas,
    conversa_do_caso_apagada: conversations.apagadas,
    passagens_apagadas: handoffs.apagadas,
    avisos_de_caso_apagados: caseAlerts.apagadas,
    avisos_de_agendamento_apagados: appointmentAlerts.apagadas,
    prospeccao_apagada: prospectingDrained.apagadas,
    observacoes_do_jev_apagadas: observationsDrained.apagadas,
    candidatos_do_golden_apagados: candidatesDrained.apagadas,
    lotes_fila: jobs.lotes,
    lotes_auditoria: rows.lotes,
    lotes_espelho: events.lotes,
    lotes_conversa_do_caso: conversations.lotes,
    lotes_passagens: handoffs.lotes,
    lotes_avisos_de_caso: caseAlerts.lotes,
    lotes_avisos_de_agendamento: appointmentAlerts.lotes,
    lotes_prospeccao: prospectingDrained.lotes,
    lotes_observacoes_do_jev: observationsDrained.lotes,
    lotes_candidatos_do_golden: candidatesDrained.lotes,
    fila_tem_resto: jobs.temResto,
    auditoria_tem_resto: rows.temResto,
    espelho_tem_resto: events.temResto,
    conversa_do_caso_tem_resto: conversations.temResto,
    passagens_tem_resto: handoffs.temResto,
    avisos_de_caso_tem_resto: caseAlerts.temResto,
    avisos_de_agendamento_tem_resto: appointmentAlerts.temResto,
    prospeccao_tem_resto: prospectingDrained.temResto,
    observacoes_do_jev_tem_resto: observationsDrained.temResto,
    rascunhos_apagados: draftsDrained.apagadas,
    lotes_rascunhos: draftsDrained.lotes,
    rascunhos_tem_resto: draftsDrained.temResto,
    candidatos_do_golden_tem_resto: candidatesDrained.temResto,
    midia_enfileirada: mediaDrained.enfileirada,
    midia_expurgada: mediaDrained.expurgada,
    lotes_midia: mediaDrained.lotes,
    midia_tem_resto: mediaDrained.temResto,
    telemetria_de_ia_apagada: telemetryDrained.apagadas,
    lotes_telemetria_de_ia: telemetryDrained.lotes,
    telemetria_de_ia_tem_resto: telemetryDrained.temResto,
    retencao_telemetria_de_ia_dias: telemetriaDeIa.dias,
    tracos_apagados: tracesDrained.apagadas,
    lotes_tracos: tracesDrained.lotes,
    tracos_tem_resto: tracesDrained.temResto,
    retencao_traco_dias: telemetriaDeIa.dias,
    ritmo_de_envio_apagado: pacingDrained.apagadas,
    lotes_ritmo_de_envio: pacingDrained.lotes,
    ritmo_de_envio_tem_resto: pacingDrained.temResto,
    retencao_ritmo_de_envio_dias: sendPacing.dias,
    copias_enviadas_apagadas: copiesDrained.apagadas,
    lotes_copias_enviadas: copiesDrained.lotes,
    copias_enviadas_tem_resto: copiesDrained.temResto,
    retencao_copias_enviadas_dias: sentCopies.dias,
    checkpoints_apagados: checkpointsDrained.apagadas,
    lotes_checkpoints: checkpointsDrained.lotes,
    checkpoints_tem_resto: checkpointsDrained.temResto,
    retencao_checkpoints_dias: checkpoints.dias,
    retencao_fila_dias: queue.dias,
    retencao_auditoria_dias: auditRetention.dias,
    retencao_espelho_dias: mirrorRetention.dias,
    retencao_conversa_do_caso_dias: caseConversation.dias,
    retencao_passagem_dias: handoff.dias,
    retencao_aviso_de_caso_dias: caseAlert.dias,
    retencao_prospeccao_dias: prospecting.dias,
    retencao_observacoes_do_jev_dias: jevObservations.dias,
    retencao_rascunho_dias: draft.dias,
    retencao_candidatos_do_golden_dias: goldenCandidates.dias,
    retencao_midia_dias: RETENCAO_MIDIA_DIAS_PISO,
    avisos: [
      queue.aviso,
      auditRetention.aviso,
      mirrorRetention.aviso,
      caseConversation.aviso,
      handoff.aviso,
      caseAlert.aviso,
      prospecting.aviso,
      jevObservations.aviso,
      draft.aviso,
      goldenCandidates.aviso,
      telemetriaDeIa.aviso,
      sendPacing.aviso,
      sentCopies.aviso,
      checkpoints.aviso,
    ].filter((a): a is string => a !== null),
    falhas: falhas,
  };
}

/**
 * Did this run change anything? That determines whether it gets an
 * audit row.
 */
export function houveEfeito(result: ResultadoDaRetencao): boolean {
  return (
    result.jobs_apagados > 0 ||
    result.auditoria_apagada > 0 ||
    // Third count: without it, a run that only purged the mirror would delete
    // rows without leaving a record — and CLAUDE.md says to audit WHEN THERE IS …
    result.espelho_apagado > 0 ||
    // Fourth, for the SAME reason, and it was nearly missed: I added the nonce purge
    // to the loop and result and forgot this line.
    result.nonces_apagados > 0 ||
    // Fifth, for the SAME reason as the two above: a run that only deleted
    // expired case conversations would leave no record — and …
    result.conversa_do_caso_apagada > 0 ||
    // Sixth, for the SAME reason: a run that only deleted expired handoff records
    // would leave no record — and CLAUDE.md says to audit …
    result.passagens_apagadas > 0 ||
    // Seventh, for the same reason: a run that only deleted delivery records
    // would leave no record — and CLAUDE.md …
    result.avisos_de_caso_apagados > 0 ||
    // Appointment alerts, for the same reason.
    result.avisos_de_agendamento_apagados > 0 ||
    // Eighth, for the SAME reason as the seven above: a run that only purged
    // expired prospecting candidates would leave no record. …
    result.prospeccao_apagada > 0 ||
    // Ninth, for the same reason: a purge without a trace is
    // silent shrinkage.
    result.observacoes_do_jev_apagadas > 0 ||
    // Tenth, for the SAME reason as the nine above: a run that only deleted
    // expired drafts would leave no record.
    result.rascunhos_apagados > 0 ||
    // Eleventh, for the same reason as the ten above: a run that only deleted
    // expired golden-set candidates would leave rows without a record …
    result.candidatos_do_golden_apagados > 0 ||
    // Twelfth, for the same reason as the eleven above: media retention
    // (#1534) queues the file and nulls the message column — draining without …
    result.midia_enfileirada > 0 ||
    result.midia_expurgada > 0 ||
    // The four from 0587, for the same reason: a forgotten predicate is silent.
    result.telemetria_de_ia_apagada > 0 ||
    result.ritmo_de_envio_apagado > 0 ||
    result.copias_enviadas_apagadas > 0 ||
    result.checkpoints_apagados > 0 ||
    // Turn trace (9021), for the same reason as the others:
    result.tracos_apagados > 0
  );
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  let admin: ReturnType<typeof createAdminClient>;
  let result: ResultadoDaRetencao;
  try {
    admin = createAdminClient();
    // Both functions are new and absent from `lib/database.types.ts` (generated from
    // a live Supabase project) — same handling as …
    const db: PodaDb = {
      async rpc(name, args) {
        const { data, error } = await admin.rpc(name as never, args as never);
        return { data: typeof data === "number" ? data : null, error };
      },
      // Tenth purge: DELETE via admin client; the database has no purge function.
      async apagarRascunhos(expiredBefore, batch) {
        const { data, error } = await admin
          .from("conversation_drafts")
          .delete()
          .lt("expires_at", expiredBefore)
          .select("id")
          .order("id")
          .limit(batch);
        return { data: Array.isArray(data) ? data.length : null, error };
      },
      // Twelfth purge (migration 0557, #1534): media retention.
      async enfileirarMidia(batch) {
        const { data, error } = await admin.rpc("fn_enfileirar_midia_vencida" as never, {
          p_limite: batch,
        } as never);
        return { data: (data ?? null) as RetornoDaFilaDeMidia | null, error };
      },
    };
    result = await podarHistorico(db, {
      JOB_QUEUE_RETENTION_DAYS: env.JOB_QUEUE_RETENTION_DAYS,
      AUDIT_LOG_RETENTION_DAYS: env.AUDIT_LOG_RETENTION_DAYS,
      CASE_CHAT_RETENTION_DAYS: env.CASE_CHAT_RETENTION_DAYS,
      PASSAGEM_RETENTION_DAYS: env.PASSAGEM_RETENTION_DAYS,
      CASE_ALERT_RETENTION_DAYS: env.CASE_ALERT_RETENTION_DAYS,
      PROSPECCAO_RETENTION_DAYS: env.PROSPECCAO_RETENTION_DAYS,
      JEV_OBSERVACOES_RETENTION_DAYS: env.JEV_OBSERVACOES_RETENTION_DAYS,
      DRAFT_RETENTION_DAYS: env.DRAFT_RETENTION_DAYS,
      GOLDEN_CANDIDATES_RETENTION_DAYS: env.GOLDEN_CANDIDATES_RETENTION_DAYS,
      AI_TELEMETRY_RETENTION_DAYS: env.AI_TELEMETRY_RETENTION_DAYS,
      PACING_LEDGER_RETENTION_DAYS: env.PACING_LEDGER_RETENTION_DAYS,
      OUTBOUND_COPIES_RETENTION_DAYS: env.OUTBOUND_COPIES_RETENTION_DAYS,
      LEAD_CHECKPOINT_RETENTION_DAYS: env.LEAD_CHECKPOINT_RETENTION_DAYS,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    logger.error("[data-retention] poda falhou", { error: detail, requestId });
    // The failure IS RECORDED. This catch only reaches client CREATION failures
    // (each purge isolates its drains since #2508):
    void audit({
      action: "retention.sweep_run",
      organizationId: null,
      bypassedRls: true,
      metadata: { falhou: true, erro: detail.slice(0, 300) },
      requestId,
    });
    return fail("internal_error", "Failed to prune history.", 500, { requestId });
  }

  // Lives HERE rather than in its own cron route for a packaging reason:
  let scan: ResultadoDaVarredura = {
    examinados: 0,
    comResiduo: 0,
    completados: [],
    temResto: false,
    falhas: [],
  };
  try {
    scan = await varrerRedacoesIncompletas(admin as unknown as ClienteDaCascata);
  } catch (err) {
    scan.falhas.push(err instanceof Error ? err.message : String(err));
  }

  for (const alert of result.avisos) {
    logger.warn("[data-retention] configuração de retenção ajustada", { aviso: alert, requestId });
  }

  // See the header: a run that deleted nothing isn't a mutation. A run that
  // deleted something ALWAYS leaves a trace — this is what keeps audit purge from …
  const hadPartialFailure = result.falhas.length > 0;
  if (houveEfeito(result) || hadPartialFailure) {
    void audit({
      action: "retention.sweep_run",
      organizationId: null,
      bypassedRls: true,
      metadata: { ...(hadPartialFailure ? { falhou: true } : {}), ...result },
      requestId,
    });
  }

  for (const failure of result.falhas) {
    logger.error("[data-retention] poda parcial falhou", { falha: failure, requestId });
  }

  for (const failure of scan.falhas) {
    logger.error("[data-retention] retomada de anonimização falhou", { falha: failure, requestId });
  }

  // One row PER CONTACT, in that contact's organization: this audit answers the data subject, and
  // a global `retention.sweep_run` row doesn't answer any one person. …
  for (const completed of scan.completados) {
    if (completed.resultado.tabelas.length > 0) {
      void audit({
        action: "lgpd.anonymize_catchup",
        organizationId: completed.organizationId,
        bypassedRls: true,
        resourceType: "contact",
        resourceId: completed.contactId,
        requestId,
        metadata: {
          contact_id: completed.contactId,
          origem: "cron.data-retention",
          redacted_tables: completed.resultado.tabelas,
          redacted_lead_ids: completed.resultado.leadsRedigidas,
          redacted_activities: completed.resultado.atividadesRedigidas,
        },
      });
    }
  }

  const body = {
    ...result,
    anonimizacoes_examinadas: scan.examinados,
    anonimizacoes_completadas: scan.completados.length,
    anonimizacoes_tem_resto: scan.temResto,
  };
  // A partial purge returns 500: the run is NOT complete, and the operator must be able to
  // distinguish that from a day when there was nothing to do.
  if (hadPartialFailure) {
    return fail("internal_error", "Failed to prune history.", 500, {
      requestId,
      details: body,
    });
  }
  return ok(body, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
