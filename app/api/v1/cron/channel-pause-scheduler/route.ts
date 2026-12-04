/** channel-pause-scheduler — the maintenance window pauses itself and RESUMES itself. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  acaoDaAgenda,
  canalElegivelParaPausa,
  canalElegivelParaRetomada,
  janelaQueHerdaAPausa,
  type AgendaDePausa,
} from "@/lib/channels/agenda-de-pausa";
import { sincronizarAvisoDoAgendador } from "@/lib/channels/aviso-do-agendador";
import { sincronizarAvisoDePausa } from "@/lib/channels/central-de-pausa";
import { recursoOcioso } from "@/lib/cron/piso-ocioso";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { idsDeOrgsParadas } from "@/lib/organizacao/operante";

export const dynamic = "force-dynamic";

/** Only live states per tick: a real installation has few windows per day. */
const SCHEDULE_LIMIT = 200;
/**
  * Cap on channels reached per tick in the "entire organization" scope. Exceeding
  * this is declared, not forgotten:
 */
const CHANNEL_LIMIT = 1000;

export type ResumoDaRodada = {
  avaliadas: number;
  pausadas: number;
  retomadas: number;
    /** Channels that remain paused because another open window inherited the pause. */
  transferidas: number;
    /** Windows that moved to `running` (the pause was fully applied). */
  iniciadas: number;
  encerradas: number;
  expiradas: number;
  semMudanca: number;
  falhas: number;
};

type ScheduleRow = AgendaDePausa & {
  id: string;
  organization_id: string;
  channel_session_id: string | null;
  paused_channel_ids: string[] | null;
  created_by: string | null;
};

type TargetChannel = { id: string; metadata: unknown };

/** The author Central names for a scheduled pause/resume. */
const WINDOW_AUTHOR = "the scheduled maintenance window";

async function channelsOfSchedule(db: SupabaseClient, schedule: ScheduleRow): Promise<TargetChannel[]> {
  let query = db
    .from("channel_sessions")
    .select("id, metadata")
    .eq("organization_id", schedule.organization_id)
    .is("archived_at", null);
  if (schedule.channel_session_id) query = query.eq("id", schedule.channel_session_id);
  const { data, error } = await query.limit(CHANNEL_LIMIT);
  if (error) throw new Error(`reading the connections: ${error.message}`);
  return (data ?? []) as TargetChannel[];
}

/**
  * Claim: only writes if the expected status is still visible. `false` means another
  * tick arrived first (not an error, an honestly lost race). …
 */
async function claim(
  db: SupabaseClient,
  schedule: ScheduleRow,
  changes: Record<string, unknown>,
  expectedStatus: string,
  now: Date,
): Promise<boolean> {
  const { data, error } = await db
    .from("channel_schedules")
    .update({ ...changes, updated_at: now.toISOString() })
    .eq("id", schedule.id)
    .eq("status", expectedStatus)
    .select("id");
  if (error) throw new Error(`writing the calendar ${schedule.id}: ${error.message}`);
  return ((data ?? []) as Array<{ id: string }>).length > 0;
}

/** One audit-trail row: one per channel this window paused or resumed. */
type AuditTrace = Parameters<typeof audit>[0];

async function pauseSchedule(
  db: SupabaseClient,
  schedule: ScheduleRow,
  now: Date,
  requestId: string,
): Promise<{ pausadas: number; falhas: number; ids: string[] }> {
  const channels = await channelsOfSchedule(db, schedule);
  const affectedIds: string[] = [];
  const trace: AuditTrace[] = [];
  let paused = 0;
  let failures = 0;

  for (const channel of channels) {
        // Only channels that are ACTIVE: one already paused (manually or by another window)
        // doesn't change ownership — that's why the schedule doesn't take over a manual pause …
    if (!canalElegivelParaPausa(channel.metadata)) continue;
    const { data, error } = await db.rpc("fn_definir_pausa_de_canal", {
      p_org: schedule.organization_id,
      p_canal: channel.id,
      p_desativado: true,
      p_origem: "schedule",
      p_agenda: schedule.id,
    });
    if (error || data !== 1) {
      failures++;
      logger.error("[channel-pause-scheduler] pausa recusada", {
        detail: error?.message ?? "canal não existe ou foi arquivado na corrida",
        canal: channel.id,
        requestId,
      });
      continue;
    }
    paused++;
    affectedIds.push(channel.id);
        // Best effort and never throws: the pause has already been recorded by the RPC.
    await sincronizarAvisoDePausa(
      db,
      { id: channel.id, organization_id: schedule.organization_id },
      { autor: WINDOW_AUTHOR, agora: now },
    );
        // Who / when / which window: the schedule's author (who clicked Schedule)
        // is included in `agendado_por`, and the action is the SAME as a manual pause.
    trace.push({
      action: "channel.disabled",
      organizationId: schedule.organization_id,
      resourceType: "channel_session",
      resourceId: channel.id,
      metadata: {
        disabled: true,
        origem: "schedule",
        agenda_id: schedule.id,
        agendado_por: schedule.created_by,
      },
      bypassedRls: true,
      requestId,
    });
  }

    // A tick that paused nothing doesn't occupy an audit-trail row — guarded by
  // `cron-audita-so-quando-ha-efeito`:
  if (trace.length > 0) {
    for (const traceEntry of trace) void audit(traceEntry);
  }

  return { pausadas: paused, falhas: failures, ids: affectedIds };
}

async function resumeSchedule(
  db: SupabaseClient,
  schedule: ScheduleRow,
  live: readonly ScheduleRow[],
  now: Date,
  requestId: string,
): Promise<{ retomadas: number; transferidas: number; falhas: number }> {
  const channels = await channelsOfSchedule(db, schedule);
  const trace: AuditTrace[] = [];
  let resumed = 0;
  let transferred = 0;
  let failures = 0;

  for (const channel of channels) {
        // The rule: paused by THIS window, and still paused. Manual pauses stay.
    if (!canalElegivelParaRetomada(channel.metadata, schedule.id)) continue;
        // Another open window covers the channel: it stays paused and ownership passes to
        // that window — its end is what resumes it. Same write, only the schedule source changes.
    const heir = janelaQueHerdaAPausa(schedule, channel.id, live, now);
    const { data, error } = await db.rpc("fn_definir_pausa_de_canal", {
      p_org: schedule.organization_id,
      p_canal: channel.id,
      p_desativado: heir !== undefined,
      p_origem: "schedule",
      p_agenda: heir?.id ?? schedule.id,
    });
    if (error || data !== 1) {
      failures++;
      logger.error("[channel-pause-scheduler] retomada recusada", {
        detail: error?.message ?? "canal não existe ou foi arquivado na corrida",
        canal: channel.id,
        requestId,
      });
      continue;
    }
    if (heir) {
      transferred++;
      continue;
    }
    resumed++;
    await sincronizarAvisoDePausa(
      db,
      { id: channel.id, organization_id: schedule.organization_id },
      { autor: WINDOW_AUTHOR, agora: now },
    );
    trace.push({
      action: "channel.enabled",
      organizationId: schedule.organization_id,
      resourceType: "channel_session",
      resourceId: channel.id,
      metadata: {
        disabled: false,
        origem: "schedule",
        agenda_id: schedule.id,
        agendado_por: schedule.created_by,
      },
      bypassedRls: true,
      requestId,
    });
  }

    // Same rule as pausing: only an effective change leaves a trace.
  if (trace.length > 0) {
    for (const traceEntry of trace) void audit(traceEntry);
  }

  return { retomadas: resumed, transferidas: transferred, falhas: failures };
}

/**
  * One full tick. `agora` is INJECTED: the cron passes `new Date()`, the test
  * passes fixed instants — the window-end boundary is proven without sleeping. …
 */
export async function aplicarAgendas(
  db: SupabaseClient,
  now: Date,
  requestId: string = randomUUID(),
): Promise<ResumoDaRodada> {
  const summary: ResumoDaRodada = {
    avaliadas: 0,
    pausadas: 0,
    retomadas: 0,
    transferidas: 0,
    iniciadas: 0,
    encerradas: 0,
    expiradas: 0,
    semMudanca: 0,
    falhas: 0,
  };

  const suspended = new Set(await idsDeOrgsParadas(db));

  const { data, error } = await db
    .from("channel_schedules")
    .select(
      "id, organization_id, channel_session_id, starts_at, ends_at, status, paused_channel_ids, created_by",
    )
    .in("status", ["scheduled", "running"])
        // Already started (or running): windows still waiting to start are not read.
    .lte("starts_at", now.toISOString())
    .limit(SCHEDULE_LIMIT);
  if (error) throw new Error(`reading the calendar: ${error.message}`);

  const live = (data ?? []) as ScheduleRow[];
  for (const schedule of live) {
        // Suspended orgs don't spend or speak: their window is ignored on this tick.
    if (suspended.has(schedule.organization_id)) {
      summary.semMudanca++;
      continue;
    }

    summary.avaliadas++;
    const action = acaoDaAgenda(schedule, now);

    if (action === "aguardando" || action === "nada") {
      summary.semMudanca++;
      continue;
    }

    if (action === "pausar") {
      const { pausadas: paused, falhas: failures, ids: affectedIds } = await pauseSchedule(db, schedule, now, requestId);
      summary.pausadas += paused;
      summary.falhas += failures;
            // Failed on a channel: the row does NOT move to `running`; the next tick
            // retries the rest (channels already paused aren't paused again — eligibility).
      if (failures > 0) continue;
      const claimed = await claim(db, schedule, { status: "running", paused_channel_ids: affectedIds }, "scheduled", now);
      if (claimed) summary.iniciadas++;
      else summary.semMudanca++;
      continue;
    }

    if (action === "expirada") {
            // Missed window: don't pause for the past. Just close it — and first, recover
            // anything left paused by a partial failure in this schedule.
      const { retomadas: resumed, transferidas: transferred, falhas: failures } = await resumeSchedule(db, schedule, live, now, requestId);
      summary.retomadas += resumed;
      summary.transferidas += transferred;
      summary.falhas += failures;
      if (failures > 0) continue;
      const claimed = await claim(db, schedule, { status: "done", paused_channel_ids: [] }, "scheduled", now);
      if (claimed) summary.expiradas++;
      else summary.semMudanca++;
      continue;
    }

        // acao === "retomar": window end.
    const { retomadas: resumed, transferidas: transferred, falhas: failures } = await resumeSchedule(db, schedule, live, now, requestId);
    summary.retomadas += resumed;
    summary.transferidas += transferred;
    summary.falhas += failures;
        // A failure remains: keep `running` and the next tick resumes the rest.
    if (failures > 0) continue;
    const claimed = await claim(db, schedule, { status: "done", paused_channel_ids: [] }, "running", now);
    if (claimed) summary.encerradas++;
    else summary.semMudanca++;
  }

  return summary;
}

/** The tick WITH the Central notice (criterion 6 of #2388). */
export async function aplicarAgendasEavisar(
  db: SupabaseClient,
  now: Date,
  requestId: string = randomUUID(),
): Promise<ResumoDaRodada> {
  try {
    const summary = await aplicarAgendas(db, now, requestId);
    await sincronizarAvisoDoAgendador(
      db,
      summary.falhas > 0
        ? {
            estado: "falhou",
            motivo: `${summary.falhas} write(s) refused in this tick`,
          }
        : { estado: "saudavel" },
      logger,
    );
    return summary;
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    await sincronizarAvisoDoAgendador(db, { estado: "falhou", motivo: detail }, logger);
    throw e;
  }
}

/** Steps that run AFTER the idle-floor gate, in file order. */
const PASSOS_DEPOIS_DO_PORTAO = ["const db", "try"] as const;
void PASSOS_DEPOIS_DO_PORTAO;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

    // #3694 (credit: @webtecnica): with no live window (nothing `scheduled`/`running`
    // that has started), the tick returned empty 120 out of 120 times.
  if (await recursoOcioso("pausa_de_canal")) return ok({ pulado: "recurso_ocioso" }, { requestId });

  const db = createAdminClient();

  try {
    const summary = await aplicarAgendasEavisar(db, new Date(), requestId);
    if (summary.falhas > 0) {
            // A cron failure is a visible error, not silence: log it with the number.
      logger.error("[channel-pause-scheduler] batida com falhas de escrita", {
        detail: `${summary.falhas} escrita(s) recusada(s); tenta de novo na próxima batida`,
        ...summary,
        requestId,
      });
    }
    return ok(summary, { requestId });
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    logger.error("[channel-pause-scheduler] batida falhou", { detail, requestId });
    return fail("internal_error", detail, 500, { requestId });
  }
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
