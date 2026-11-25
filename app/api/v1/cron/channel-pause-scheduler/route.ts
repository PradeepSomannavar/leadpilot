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
import { autorizaCron } from "@/lib/auth/cron-auth";
import { idsDeOrgsParadas } from "@/lib/organizacao/operante";

export const dynamic = "force-dynamic";

/** Only live states per tick: a real installation has few windows per day. */
const LIMITE_AGENDAS = 200;
/**
  * Cap on channels reached per tick in the "entire organization" scope. Exceeding
  * this is declared, not forgotten:
 */
const LIMITE_CANAIS = 1000;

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

type AgendaDaTabela = AgendaDePausa & {
  id: string;
  organization_id: string;
  channel_session_id: string | null;
  paused_channel_ids: string[] | null;
  created_by: string | null;
};

type CanalAlvo = { id: string; metadata: unknown };

/** The author Central names for a scheduled pause/resume. */
const AUTOR_DA_JANELA = "the scheduled maintenance window";

async function canaisDaAgenda(db: SupabaseClient, agenda: AgendaDaTabela): Promise<CanalAlvo[]> {
  let consulta = db
    .from("channel_sessions")
    .select("id, metadata")
    .eq("organization_id", agenda.organization_id)
    .is("archived_at", null);
  if (agenda.channel_session_id) consulta = consulta.eq("id", agenda.channel_session_id);
  const { data, error } = await consulta.limit(LIMITE_CANAIS);
  if (error) throw new Error(`reading the connections: ${error.message}`);
  return (data ?? []) as CanalAlvo[];
}

/**
  * Claim: only writes if the expected status is still visible. `false` means another
  * tick arrived first (not an error, an honestly lost race). …
 */
async function marcar(
  db: SupabaseClient,
  agenda: AgendaDaTabela,
  patch: Record<string, unknown>,
  statusEsperado: string,
  agora: Date,
): Promise<boolean> {
  const { data, error } = await db
    .from("channel_schedules")
    .update({ ...patch, updated_at: agora.toISOString() })
    .eq("id", agenda.id)
    .eq("status", statusEsperado)
    .select("id");
  if (error) throw new Error(`writing the calendar ${agenda.id}: ${error.message}`);
  return ((data ?? []) as Array<{ id: string }>).length > 0;
}

/** One audit-trail row: one per channel this window paused or resumed. */
type Rastro = Parameters<typeof audit>[0];

async function pausarAgenda(
  db: SupabaseClient,
  agenda: AgendaDaTabela,
  agora: Date,
  requestId: string,
): Promise<{ pausadas: number; falhas: number; ids: string[] }> {
  const canais = await canaisDaAgenda(db, agenda);
  const ids: string[] = [];
  const trilha: Rastro[] = [];
  let pausadas = 0;
  let falhas = 0;

  for (const canal of canais) {
        // Only channels that are ACTIVE: one already paused (manually or by another window)
        // doesn't change ownership — that's why the schedule doesn't take over a manual pause …
    if (!canalElegivelParaPausa(canal.metadata)) continue;
    const { data, error } = await db.rpc("fn_definir_pausa_de_canal", {
      p_org: agenda.organization_id,
      p_canal: canal.id,
      p_desativado: true,
      p_origem: "schedule",
      p_agenda: agenda.id,
    });
    if (error || data !== 1) {
      falhas++;
      logger.error("[channel-pause-scheduler] pausa recusada", {
        detail: error?.message ?? "canal não existe ou foi arquivado na corrida",
        canal: canal.id,
        requestId,
      });
      continue;
    }
    pausadas++;
    ids.push(canal.id);
        // Best effort and never throws: the pause has already been recorded by the RPC.
    await sincronizarAvisoDePausa(
      db,
      { id: canal.id, organization_id: agenda.organization_id },
      { autor: AUTOR_DA_JANELA, agora },
    );
        // Who / when / which window: the schedule's author (who clicked Schedule)
        // is included in `agendado_por`, and the action is the SAME as a manual pause.
    trilha.push({
      action: "channel.disabled",
      organizationId: agenda.organization_id,
      resourceType: "channel_session",
      resourceId: canal.id,
      metadata: {
        disabled: true,
        origem: "schedule",
        agenda_id: agenda.id,
        agendado_por: agenda.created_by,
      },
      bypassedRls: true,
      requestId,
    });
  }

    // A tick that paused nothing doesn't occupy an audit-trail row — guarded by
  // `cron-audita-so-quando-ha-efeito`:
  if (trilha.length > 0) {
    for (const rastro of trilha) void audit(rastro);
  }

  return { pausadas, falhas, ids };
}

async function retomarAgenda(
  db: SupabaseClient,
  agenda: AgendaDaTabela,
  vivas: readonly AgendaDaTabela[],
  agora: Date,
  requestId: string,
): Promise<{ retomadas: number; transferidas: number; falhas: number }> {
  const canais = await canaisDaAgenda(db, agenda);
  const trilha: Rastro[] = [];
  let retomadas = 0;
  let transferidas = 0;
  let falhas = 0;

  for (const canal of canais) {
        // The rule: paused by THIS window, and still paused. Manual pauses stay.
    if (!canalElegivelParaRetomada(canal.metadata, agenda.id)) continue;
        // Another open window covers the channel: it stays paused and ownership passes to
        // that window — its end is what resumes it. Same write, only the schedule source changes.
    const herdeira = janelaQueHerdaAPausa(agenda, canal.id, vivas, agora);
    const { data, error } = await db.rpc("fn_definir_pausa_de_canal", {
      p_org: agenda.organization_id,
      p_canal: canal.id,
      p_desativado: herdeira !== undefined,
      p_origem: "schedule",
      p_agenda: herdeira?.id ?? agenda.id,
    });
    if (error || data !== 1) {
      falhas++;
      logger.error("[channel-pause-scheduler] retomada recusada", {
        detail: error?.message ?? "canal não existe ou foi arquivado na corrida",
        canal: canal.id,
        requestId,
      });
      continue;
    }
    if (herdeira) {
      transferidas++;
      continue;
    }
    retomadas++;
    await sincronizarAvisoDePausa(
      db,
      { id: canal.id, organization_id: agenda.organization_id },
      { autor: AUTOR_DA_JANELA, agora },
    );
    trilha.push({
      action: "channel.enabled",
      organizationId: agenda.organization_id,
      resourceType: "channel_session",
      resourceId: canal.id,
      metadata: {
        disabled: false,
        origem: "schedule",
        agenda_id: agenda.id,
        agendado_por: agenda.created_by,
      },
      bypassedRls: true,
      requestId,
    });
  }

    // Same rule as pausing: only an effective change leaves a trace.
  if (trilha.length > 0) {
    for (const rastro of trilha) void audit(rastro);
  }

  return { retomadas, transferidas, falhas };
}

/**
  * One full tick. `agora` is INJECTED: the cron passes `new Date()`, the test
  * passes fixed instants — the window-end boundary is proven without sleeping. …
 */
export async function aplicarAgendas(
  db: SupabaseClient,
  agora: Date,
  requestId: string = randomUUID(),
): Promise<ResumoDaRodada> {
  const resumo: ResumoDaRodada = {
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

  const paradas = new Set(await idsDeOrgsParadas(db));

  const { data, error } = await db
    .from("channel_schedules")
    .select(
      "id, organization_id, channel_session_id, starts_at, ends_at, status, paused_channel_ids, created_by",
    )
    .in("status", ["scheduled", "running"])
        // Already started (or running): windows still waiting to start are not read.
    .lte("starts_at", agora.toISOString())
    .limit(LIMITE_AGENDAS);
  if (error) throw new Error(`reading the calendar: ${error.message}`);

  const vivas = (data ?? []) as AgendaDaTabela[];
  for (const agenda of vivas) {
        // Suspended orgs don't spend or speak: their window is ignored on this tick.
    if (paradas.has(agenda.organization_id)) {
      resumo.semMudanca++;
      continue;
    }

    resumo.avaliadas++;
    const acao = acaoDaAgenda(agenda, agora);

    if (acao === "aguardando" || acao === "nada") {
      resumo.semMudanca++;
      continue;
    }

    if (acao === "pausar") {
      const { pausadas, falhas, ids } = await pausarAgenda(db, agenda, agora, requestId);
      resumo.pausadas += pausadas;
      resumo.falhas += falhas;
            // Failed on a channel: the row does NOT move to `running`; the next tick
            // retries the rest (channels already paused aren't paused again — eligibility).
      if (falhas > 0) continue;
      const reivindicou = await marcar(db, agenda, { status: "running", paused_channel_ids: ids }, "scheduled", agora);
      if (reivindicou) resumo.iniciadas++;
      else resumo.semMudanca++;
      continue;
    }

    if (acao === "expirada") {
            // Missed window: don't pause for the past. Just close it — and first, recover
            // anything left paused by a partial failure in this schedule.
      const { retomadas, transferidas, falhas } = await retomarAgenda(db, agenda, vivas, agora, requestId);
      resumo.retomadas += retomadas;
      resumo.transferidas += transferidas;
      resumo.falhas += falhas;
      if (falhas > 0) continue;
      const reivindicou = await marcar(db, agenda, { status: "done", paused_channel_ids: [] }, "scheduled", agora);
      if (reivindicou) resumo.expiradas++;
      else resumo.semMudanca++;
      continue;
    }

        // acao === "retomar": window end.
    const { retomadas, transferidas, falhas } = await retomarAgenda(db, agenda, vivas, agora, requestId);
    resumo.retomadas += retomadas;
    resumo.transferidas += transferidas;
    resumo.falhas += falhas;
        // A failure remains: keep `running` and the next tick resumes the rest.
    if (falhas > 0) continue;
    const reivindicou = await marcar(db, agenda, { status: "done", paused_channel_ids: [] }, "running", agora);
    if (reivindicou) resumo.encerradas++;
    else resumo.semMudanca++;
  }

  return resumo;
}

/** The tick WITH the Central notice (criterion 6 of #2388). */
export async function aplicarAgendasEavisar(
  db: SupabaseClient,
  agora: Date,
  requestId: string = randomUUID(),
): Promise<ResumoDaRodada> {
  try {
    const resumo = await aplicarAgendas(db, agora, requestId);
    await sincronizarAvisoDoAgendador(
      db,
      resumo.falhas > 0
        ? {
            estado: "falhou",
            motivo: `${resumo.falhas} write(s) refused in this tick`,
          }
        : { estado: "saudavel" },
      logger,
    );
    return resumo;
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

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

    // #3694 (credit: @webtecnica): with no live window (nothing `scheduled`/`running`
    // that has started), the tick returned empty 120 out of 120 times.
  if (await recursoOcioso("pausa_de_canal")) return ok({ pulado: "recurso_ocioso" }, { requestId });

  const db = createAdminClient();

  try {
    const resumo = await aplicarAgendasEavisar(db, new Date(), requestId);
    if (resumo.falhas > 0) {
            // A cron failure is a visible error, not silence: log it with the number.
      logger.error("[channel-pause-scheduler] batida com falhas de escrita", {
        detail: `${resumo.falhas} escrita(s) recusada(s); tenta de novo na próxima batida`,
        ...resumo,
        requestId,
      });
    }
    return ok(resumo, { requestId });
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
