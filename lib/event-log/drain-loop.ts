
import type { SupabaseClient } from '@supabase/supabase-js';

import type { Logger } from '@/lib/agent-engine/obs/logger';
import { sincronizarAvisoDoLacoDeEventLog } from '@/lib/event-log/aviso-do-laco';
import {
  sinalDeTrabalhoDoLacoDeEventLog,
  type SinalDeTrabalhoDeEventLog,
} from '@/lib/event-log/sinal-de-trabalho';


import type { DrainSummary } from '@/lib/event-log/drain';

export interface EventLogDrainKnobs {

  intervalMs: number;

  idleIntervalMs: number;

  idleMaxMs: number;

  staleSweepMs: number;

  batchSize: number;
}



type DrainFn = (
  admin: SupabaseClient,
  opts?: { limit?: number; varrerPresos?: boolean },
) => Promise<DrainSummary>;

interface Deps {
  drainEventLog: DrainFn;
  admin: SupabaseClient;
}


export interface DepsDoLaco {
  sinal?: SinalDeTrabalhoDeEventLog;
}


export const MARCA_LACO_CARREGADO = 'event-log drain: loop loaded';

/** Estado do laço para quem pergunta de fora — hoje, o `/healthz` do worker. */
export interface ProntidaoDoLacoDeEventLog {

  carregado: boolean;

  motivo: string | null;
}

const STILL_NOT_ATTEMPTED = 'the loop hasn\'t tried to load yet';

let readiness: ProntidaoDoLacoDeEventLog = {
  carregado: false,
  motivo: STILL_NOT_ATTEMPTED,
};

/**
 * Cópia do estado. Nunca lança: o `/healthz` não pode ser o motivo de o worker
 * cair — quem está degradado não ganha o direito de derrubar o resto.
 */
export function prontidaoDoLacoDeEventLog(): ProntidaoDoLacoDeEventLog {
  return { carregado: readiness.carregado, motivo: readiness.motivo };
}


export function _reiniciarProntidaoDoLaco(): void {
  readiness = { carregado: false, motivo: STILL_NOT_ATTEMPTED };
}


export async function carregarDepsDoLaco(log: Logger): Promise<Deps | null> {
  let adminForNotice: SupabaseClient | null = null;

  try {


    const { createAdminClient } = await import('@/lib/supabase/admin');
    adminForNotice = createAdminClient();
    const { drainEventLog } = await import('@/lib/event-log/drain');
    const { ensureHandlersRegistered } = await import('@/lib/event-log/register-handlers');
    ensureHandlersRegistered();

    const deps: Deps = { drainEventLog, admin: adminForNotice };
    // A prontidão sai ANTES de resolver o aviso antigo: ela depende só das deps,
    // e o round-trip até a Central não pode deixar o /healthz dizendo …
    readiness = { carregado: true, motivo: null };
    log.info(MARCA_LACO_CARREGADO, { carregado: true });
    await sincronizarAvisoDoLacoDeEventLog(adminForNotice, 'saudavel', log);
    return deps;
  } catch (err) {
    const reason = (err instanceof Error ? err.message : String(err)).slice(0, 300);
    readiness = { carregado: false, motivo: reason };


    log.error(
      'event-log drain OFF — falha ao carregar dependências do laço; os handlers seguem só pelo cron event-log-drain',
      { error: reason },
    );



    if (adminForNotice) {
      await sincronizarAvisoDoLacoDeEventLog(adminForNotice, 'degradado', log);
    }
    return null;
  }
}


const EXPONENT_MAXIMUM = 30;


function capOfBackoff(knobs: EventLogDrainKnobs): number {
  const cap = knobs.idleMaxMs;
  if (!Number.isFinite(cap) || cap <= 0) return knobs.idleIntervalMs;
  return Math.max(knobs.idleIntervalMs, cap);
}


function roundsValid(rounds: number): number {
  if (!Number.isFinite(rounds) || rounds <= 0) return 0;
  return Math.min(Math.floor(rounds), EXPONENT_MAXIMUM);
}


export function rodadasAteOTeto(knobs: EventLogDrainKnobs): number {
  const capLocal = capOfBackoff(knobs);
  if (!(knobs.idleIntervalMs > 0) || capLocal <= knobs.idleIntervalMs) return 0;
  return Math.min(Math.ceil(Math.log2(capLocal / knobs.idleIntervalMs)), EXPONENT_MAXIMUM);
}


export function esperaOciosa(knobs: EventLogDrainKnobs, roundsIdle: number): number {
  const wait = knobs.idleIntervalMs * 2 ** roundsValid(roundsIdle);
  return Math.min(wait, capOfBackoff(knobs));
}


export function proximaRodadaOciosa(summary: DrainSummary, roundsIdleLocal: number): number {
  const doneLocal = summary.done + summary.retried + summary.failed + summary.dead;
  if (doneLocal > 0) return 0;
  return Math.min(roundsValid(roundsIdleLocal) + 1, EXPONENT_MAXIMUM);
}


export function proximaEspera(
  summaryLocal: DrainSummary,
  knobs: EventLogDrainKnobs,
  roundsIdleLocal2 = 0,
): number {
  const doneLocal2 = summaryLocal.done + summaryLocal.retried + summaryLocal.failed + summaryLocal.dead;
  return doneLocal2 > 0 ? knobs.intervalMs : esperaOciosa(knobs, roundsIdleLocal2);
}


export async function runEventLogDrainLoop(
  knobs: EventLogDrainKnobs,
  log: Logger,
  signal: AbortSignal,
  opts: DepsDoLaco = {},
): Promise<void> {
  const deps = await carregarDepsDoLaco(log);
  if (!deps) return;

  const signalLocal = opts.sinal ?? sinalDeTrabalhoDoLacoDeEventLog();



  let roundsIdleLocal3 = 0;
  // `-Infinity` = o PRIMEIRO tick sempre varre `processing` preso;
  let lastScanMs = Number.NEGATIVE_INFINITY;
  const inCapAFromOf = rodadasAteOTeto(knobs);
  const empty: DrainSummary = { scanned: 0, done: 0, retried: 0, failed: 0, dead: 0 };

  while (!signal.aborted) {


    signalLocal.inicioDoTick();


    let waitLocal = esperaOciosa(knobs, roundsIdleLocal3);
    try {


      const nowLocal = Date.now();
      const inCap = roundsIdleLocal3 >= inCapAFromOf;
      const scanStuck = inCap || nowLocal - lastScanMs >= knobs.staleSweepMs;
      if (scanStuck) lastScanMs = nowLocal;

      const summaryLocal2 = await deps.drainEventLog(deps.admin, {
        limit: knobs.batchSize,
        varrerPresos: scanStuck,
      });
      waitLocal = proximaEspera(summaryLocal2, knobs, roundsIdleLocal3);
      roundsIdleLocal3 = proximaRodadaOciosa(summaryLocal2, roundsIdleLocal3);
      if (summaryLocal2.done + summaryLocal2.retried + summaryLocal2.failed + summaryLocal2.dead > 0) {
        log.info('event-log drain: tick', { ...summaryLocal2 });
      }
    } catch (err) {
      log.error('event-log drain: tick falhou', {
        error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
      });
      roundsIdleLocal3 = proximaRodadaOciosa(empty, roundsIdleLocal3);
      waitLocal = esperaOciosa(knobs, roundsIdleLocal3);
    }
    await signalLocal.dormir(waitLocal, signal);
  }
}
