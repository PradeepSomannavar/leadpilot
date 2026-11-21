/** O laço que roda os handlers do `event_log` DENTRO do worker. */
import type { SupabaseClient } from '@supabase/supabase-js';

import type { Logger } from '@/lib/agent-engine/obs/logger';
import { sincronizarAvisoDoLacoDeEventLog } from '@/lib/event-log/aviso-do-laco';
import {
  sinalDeTrabalhoDoLacoDeEventLog,
  type SinalDeTrabalhoDeEventLog,
} from '@/lib/event-log/sinal-de-trabalho';
// `import type` e nunca import de valor: em runtime esta linha desaparece, e é
// isso que mantém a cadeia que termina em `@/lib/env` fora do boot do worker.
import type { DrainSummary } from '@/lib/event-log/drain';

export interface EventLogDrainKnobs {
  /** Espera entre ticks que FIZERAM trabalho. */
  intervalMs: number;
  /** Espera entre ticks ociosos — o piso do recuo. */
  idleIntervalMs: number;
  /**
   * Teto do recuo exponencial do ocioso. Sem ele o recuo cresceria sem limite e
   * um evento que chegasse às 3h esperaria horas pelo próximo tick.
   */
  idleMaxMs: number;
  /** Intervalo MÁXIMO entre duas varreduras de `processing` preso. */
  staleSweepMs: number;
  /** Teto de eventos por tick. */
  batchSize: number;
}

// Assinatura escrita à mão em vez de `typeof import(...)`: a regra
// `consistent-type-imports` proíbe a anotação `import()`.
type DrainFn = (
  admin: SupabaseClient,
  opts?: { limit?: number; varrerPresos?: boolean },
) => Promise<DrainSummary>;

interface Deps {
  drainEventLog: DrainFn;
  admin: SupabaseClient;
}

/** O que o laço aceita de fora, além dos knobs. Hoje só o sinal de trabalho: */
export interface DepsDoLaco {
  sinal?: SinalDeTrabalhoDeEventLog;
}

/** A marca que o gate de publicação procura no log do worker. */
export const MARCA_LACO_CARREGADO = 'event-log drain: loop loaded';

/** Estado do laço para quem pergunta de fora — hoje, o `/healthz` do worker. */
export interface ProntidaoDoLacoDeEventLog {
  /** `true` só depois de a cadeia inteira (drain + handlers + admin) montar. */
  carregado: boolean;
  /** Motivo curto quando `carregado: false`; `null` quando carregou. */
  motivo: string | null;
}

const AINDA_NAO_TENTOU = 'the loop hasn\'t tried to load yet';

let prontidao: ProntidaoDoLacoDeEventLog = {
  carregado: false,
  motivo: AINDA_NAO_TENTOU,
};

/**
 * Cópia do estado. Nunca lança: o `/healthz` não pode ser o motivo de o worker
 * cair — quem está degradado não ganha o direito de derrubar o resto.
 */
export function prontidaoDoLacoDeEventLog(): ProntidaoDoLacoDeEventLog {
  return { carregado: prontidao.carregado, motivo: prontidao.motivo };
}

/** Só para teste: volta ao estado de quem ainda não tentou carregar. */
export function _reiniciarProntidaoDoLaco(): void {
  prontidao = { carregado: false, motivo: AINDA_NAO_TENTOU };
}

/** Carrega a cadeia do drain sem deixar que ela derrube o worker. */
export async function carregarDepsDoLaco(log: Logger): Promise<Deps | null> {
  let adminParaAviso: SupabaseClient | null = null;

  try {
    // O admin sobe PRIMEIRO de propósito: se um import posterior do drain ou dos
    // handlers quebrar, ainda existe um canal independente para contar o …
    const { createAdminClient } = await import('@/lib/supabase/admin');
    adminParaAviso = createAdminClient();
    const { drainEventLog } = await import('@/lib/event-log/drain');
    const { ensureHandlersRegistered } = await import('@/lib/event-log/register-handlers');
    ensureHandlersRegistered();

    const deps: Deps = { drainEventLog, admin: adminParaAviso };
    // A prontidão sai ANTES de resolver o aviso antigo: ela depende só das deps,
    // e o round-trip até a Central não pode deixar o /healthz dizendo …
    prontidao = { carregado: true, motivo: null };
    log.info(MARCA_LACO_CARREGADO, { carregado: true });
    await sincronizarAvisoDoLacoDeEventLog(adminParaAviso, 'saudavel', log);
    return deps;
  } catch (err) {
    const motivo = (err instanceof Error ? err.message : String(err)).slice(0, 300);
    prontidao = { carregado: false, motivo };
    // `error`, e não o `warn` de antes: laço que não carrega é INCIDENTE, não
    // aviso.
    log.error(
      'event-log drain OFF — falha ao carregar dependências do laço; os handlers seguem só pelo cron event-log-drain',
      { error: motivo },
    );

    // Sem o admin client não há por onde avisar a Central: tentar de novo
    // falharia pelo mesmo motivo.
    if (adminParaAviso) {
      await sincronizarAvisoDoLacoDeEventLog(adminParaAviso, 'degradado', log);
    }
    return null;
  }
}

/**
 * Clamp do expoente. `2 ** 30` já supera qualquer teto razoável (10 s × 2³⁰ ≈
 * 340 anos) e segue sendo um número exato — sem isto, um contador absurdo …
 */
const EXPOENTE_MAXIMO = 30;

/** O teto do recuo, normalizado. */
function tetoDoRecuo(knobs: EventLogDrainKnobs): number {
  const teto = knobs.idleMaxMs;
  if (!Number.isFinite(teto) || teto <= 0) return knobs.idleIntervalMs;
  return Math.max(knobs.idleIntervalMs, teto);
}

/** Contador de rodadas ociosas saneado: inteiro, não negativo, dentro do clamp. */
function rodadasValidas(rodadas: number): number {
  if (!Number.isFinite(rodadas) || rodadas <= 0) return 0;
  return Math.min(Math.floor(rodadas), EXPOENTE_MAXIMO);
}

/** Quantas rodadas ociosas até o recuo bater no teto — `ceil(log2(teto/piso))`. */
export function rodadasAteOTeto(knobs: EventLogDrainKnobs): number {
  const teto = tetoDoRecuo(knobs);
  if (!(knobs.idleIntervalMs > 0) || teto <= knobs.idleIntervalMs) return 0;
  return Math.min(Math.ceil(Math.log2(teto / knobs.idleIntervalMs)), EXPOENTE_MAXIMO);
}

/** A espera de uma rodada ociosa: `min(piso × 2^rodadas, teto)`. */
export function esperaOciosa(knobs: EventLogDrainKnobs, rodadasOciosas: number): number {
  const espera = knobs.idleIntervalMs * 2 ** rodadasValidas(rodadasOciosas);
  return Math.min(espera, tetoDoRecuo(knobs));
}

/** O contador da PRÓXIMA rodada: trabalho zera, ocioso soma um. */
export function proximaRodadaOciosa(resumo: DrainSummary, rodadasOciosas: number): number {
  const feitos = resumo.done + resumo.retried + resumo.failed + resumo.dead;
  if (feitos > 0) return 0;
  return Math.min(rodadasValidas(rodadasOciosas) + 1, EXPOENTE_MAXIMO);
}

/**
 * A regra de ritmo, sem relógio: tick que MEXEU em alguma linha mantém o laço
 * rápido (e zera o recuo); tick ocioso recua — 10 s, 20 s, 30 s, 30 s… (com o teto default)
 */
export function proximaEspera(
  resumo: DrainSummary,
  knobs: EventLogDrainKnobs,
  rodadasOciosas = 0,
): number {
  const feitos = resumo.done + resumo.retried + resumo.failed + resumo.dead;
  return feitos > 0 ? knobs.intervalMs : esperaOciosa(knobs, rodadasOciosas);
}

/**
 * A soneca do laço. Quem corta é `dormir()` do sinal: `acordar()` resolve a
 * espera em curso, e o pedido feito sem ninguém dormindo é gasto aqui — o …
 */
export async function runEventLogDrainLoop(
  knobs: EventLogDrainKnobs,
  log: Logger,
  signal: AbortSignal,
  opts: DepsDoLaco = {},
): Promise<void> {
  const deps = await carregarDepsDoLaco(log);
  if (!deps) return;

  const sinal = opts.sinal ?? sinalDeTrabalhoDoLacoDeEventLog();

  // O contador e o relógio moram AQUI, não na regra: `proximaEspera` continua
  // pura e é o laço quem sabe quantas voltas ociosas já passaram.
  let rodadasOciosas = 0;
  // `-Infinity` = o PRIMEIRO tick sempre varre `processing` preso;
  let ultimaVarreduraMs = Number.NEGATIVE_INFINITY;
  const noTetoAPartirDe = rodadasAteOTeto(knobs);
  const vazio: DrainSummary = { scanned: 0, done: 0, retried: 0, failed: 0, dead: 0 };

  while (!signal.aborted) {
    // O tick paga o corte da soneca anterior: daqui para baixo, um `acordar()`
    // novo volta a comprar um tick.
    sinal.inicioDoTick();
    // Tick que EXPLODE não pode acelerar o laço: no erro não há resumo, e o
    // erro conta como rodada ociosa — um banco fora do ar lançaria a cada …
    let espera = esperaOciosa(knobs, rodadasOciosas);
    try {
      // A segunda leitura da rodada (os `processing` com `updated_at` velho)
      // procura linhas MINUTOS atrasadas — rodá-la a cada 10 s era trabalho sem …
      const agora = Date.now();
      const noTeto = rodadasOciosas >= noTetoAPartirDe;
      const varrerPresos = noTeto || agora - ultimaVarreduraMs >= knobs.staleSweepMs;
      if (varrerPresos) ultimaVarreduraMs = agora;

      const resumo = await deps.drainEventLog(deps.admin, {
        limit: knobs.batchSize,
        varrerPresos,
      });
      espera = proximaEspera(resumo, knobs, rodadasOciosas);
      rodadasOciosas = proximaRodadaOciosa(resumo, rodadasOciosas);
      if (resumo.done + resumo.retried + resumo.failed + resumo.dead > 0) {
        log.info('event-log drain: tick', { ...resumo });
      }
    } catch (err) {
      log.error('event-log drain: tick falhou', {
        error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
      });
      rodadasOciosas = proximaRodadaOciosa(vazio, rodadasOciosas);
      espera = esperaOciosa(knobs, rodadasOciosas);
    }
    await sinal.dormir(espera, signal);
  }
}
