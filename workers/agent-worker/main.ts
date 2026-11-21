import { disporJobAposFalha } from "./dispor-job-apos-falha";
import { createApprovedReplyHandler } from "@/lib/agent-engine/agent/approved-reply";
import { turnKnobsFromEnv } from "@/lib/agent-engine/agent/turn-knobs";
import { createMeetDeliveryHandler } from "@/lib/agent-engine/agent/meet-delivery";
import { claimOfJob } from "@/lib/agent-engine/queue/claim";
import { AgendaDeferredError } from "@/lib/agenda/protecao-followup";
import { withServiceJob } from "@/lib/atendimento/fronteira-server";
import { StaleServiceBoundaryError } from "@/lib/atendimento/fronteira";
/**
 * Worker 24/7 do agent-engine (fusão Vendaval → DeskcommCRM) — o processo
 * long-running que o CRM não tinha:
 */

// Sentry precisa iniciar antes de qualquer import de lógica de negócio:
import * as Sentry from "@sentry/nextjs";
import { resolveSentryDsn, isCommunityDsn, DEFAULT_SENTRY_DSN } from "@/lib/sentry/dsn";
import { opcoesDePrivacidade } from "@/lib/sentry/privacidade";

const sentryDsn = resolveSentryDsn(process.env.SENTRY_DSN);
const sentryCommunity = isCommunityDsn(sentryDsn);

Sentry.init({
  dsn: sentryDsn,

  // No Sentry da comunidade, só erro (issue #100). Ver isCommunityDsn().
  tracesSampleRate: sentryCommunity ? 0 : 1,

  // Coleta restrita + scrub, num ponto só (Sentry 11 coleta amplo por default).
  ...opcoesDePrivacidade,
});

// Transparência de telemetria (mesma mensagem de sentry.server.config.ts,
// adaptada para o processo worker):
if (!sentryDsn) {
  console.info("[telemetria] worker: Desligada (SENTRY_DSN=off) — nenhum erro é enviado.");
} else if (sentryDsn === DEFAULT_SENTRY_DSN) {
  console.info(
    "[telemetria] worker: Relatórios de erro anonimizados ATIVOS (Sentry da comunidade). " +
      "Sem rastreamento de performance nem replay de sessão. " +
      "Desligue com SENTRY_DSN=off, ou envie pro seu com SENTRY_DSN=<seu-dsn>.",
  );
} else {
  console.info("[telemetria] worker: Erros sendo enviados ao Sentry configurado em SENTRY_DSN.");
}

import { hostname } from "node:os";

import type pg from "pg";

import { createInboundTurnHandler } from "@/lib/agent-engine/agent/inbound-turn";
import {
  createFollowupTurnHandler,
  type FollowupTurnDeps,
} from "@/lib/agent-engine/agent/followup-turn";
import { createCaseReplyTurnHandler } from "@/lib/agent-engine/agent/case-reply-turn";
import { createOperatorTurnHandler } from "@/lib/agent-engine/agent/operator-turn";
import { createHistoryAnalysisHandler } from "@/lib/agent-engine/agent/history-analysis";
import { completeTurnForEnrollment, createPgAdminClient } from "@/lib/followup/turn-bridge";
import { seedPlatformPlaybook } from "@/lib/agent-engine/agent/playbook-seed";
import { runCronLoop } from "@/lib/agent-engine/cron/scheduler";
import { createPool } from "@/lib/agent-engine/db/pool";
import {
  carregarComportamentoPorPool,
  pisoDoComportamentoDoMotor,
} from "@/lib/instalacao/comportamento-sql";
import { prontidaoDoDrainDaIa, runDrainLoop } from "@/lib/agent-engine/edge/crm/drain";
import { sincronizarAvisoDoDrain } from "@/lib/agent-engine/edge/crm/vigilancia-do-drain";
import { runEventLogDrainLoop } from "@/lib/event-log/drain-loop";
import { crmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/crm/mcp-client";
import { enforceHolds } from "@/lib/agent-engine/edge/crm/session-watchdog";
import { runVoiceCallsBridgeLoop } from "@/lib/wacalls/events-bridge";
import { runSessionWatchdogLoop } from "@/lib/agent-engine/edge/crm/session-reconciler";
import { runHealthLoop } from "@/lib/agent-engine/health/circuit";
import { runFlywheelLoop } from "@/lib/agent-engine/flywheel/live";
import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/run-model-call";
import { loadEnv, type Env } from "@/lib/agent-engine/env";
import { urlDoSupabaseNoServidor } from "@/lib/supabase/url-do-servidor";
import { createLogger, type Logger } from "@/lib/agent-engine/obs/logger";
import {
  evaluateCacheHitAlert,
  recordRunMetrics,
  type CacheAlertKnobs,
} from "@/lib/agent-engine/obs/metrics";
import { rodarLoopDaFila } from "@/lib/agent-engine/queue/loop";
import { criarSonecaDaFila } from "@/lib/agent-engine/queue/soneca";
import { createHealthzServer } from "./healthz";
import { desligarNoPrazo } from "./desligamento-no-prazo";
import {
  adiarAteORecarregar,
  avisarFaltaDeSaldo,
  deveEsperarSaldo,
  encerrarAvisoDeFaltaDeSaldo,
  esperouPorSaldo,
  jaNaoHaOQueResponder,
} from "@/lib/agent-engine/queue/espera-de-saldo";
import {
  claimJobs,
  completeJob,
  faltaParaOProximoJob,
  reapExpiredJobs,
  type JobKind,
  type JobRow,
} from "@/lib/agent-engine/queue/queue";

export interface JobHandlerContext {
  workerId: string;
}
export type JobHandler = (job: JobRow, pool: pg.Pool, ctx: JobHandlerContext) => Promise<void>;

/** 1ª linha, truncada — PII fora de log. */
function errMsg(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return (message.split("\n", 1)[0] ?? "").slice(0, 300);
}

/** VETO PERMANENTE DE NEGÓCIO × INCIDENTE DE SISTEMA — a fila precisa distinguir. */
function ehVetoPermanenteDeNegocio(err: unknown): boolean {
  return (
    typeof err === "object" && err !== null && (err as { terminal?: unknown }).terminal === true
  );
}

/**
 * O boot NÃO aplica migrations (ato de deploy, via supabase/migrations + kit) —
 * só confere que o schema do harness existe e recusa subir sem ele.
 */
async function assertHarnessSchema(pool: pg.Pool): Promise<void> {
  const sentinels = ["job_queue", "lead_checkpoints", "agent_inbox_items", "send_ledger"];
  const { rows } = await pool.query<{ missing: string }>(
    `select t.name as missing
     from unnest($1::text[]) as t(name)
     where to_regclass('public.' || t.name) is null`,
    [sentinels],
  );
  if (rows.length > 0) {
    throw new Error(
      `harness schema missing from the database (tables: ${rows.map((r) => r.missing).join(", ")}) — apply migration 0050_agent_harness before starting the worker`,
    );
  }
}

/** O `/healthz` + `/metrics` do worker moram em `./healthz` desde a #2505: */

export async function startWorker(
  env: Env,
  handlers: Map<JobKind, JobHandler>,
  log: Logger = createLogger(),
): Promise<void> {
  const pool = createPool(env.SUPABASE_DB_URL, (err) =>
    log.error("pool: conexão caiu — recria no próximo uso", { error: errMsg(err) }),
  );
  const workerId = `agent-engine-${hostname()}-${process.pid}`;

  await assertHarnessSchema(pool);

  // Self-host limpo: sem ponteiro platform, TODO inbound_turn morre.
  const playbookSeed = await seedPlatformPlaybook(pool);
  if (playbookSeed === "seeded") {
    log.info("playbook platform seedado no boot (primeiro boot do self-host)");
  }

  const bootReap = await reapExpiredJobs(pool, {
    visibilityTimeoutMs: env.QUEUE_VISIBILITY_TIMEOUT_MS,
  });
  if (bootReap.revived + bootReap.dead > 0) {
    log.warn("órfãos soltos no boot", bootReap);
  }

  // O comportamento da INSTALAÇÃO entra no processo ANTES dos laços que
  // consomem turnos:
  await carregarComportamentoPorPool(pool, pisoDoComportamentoDoMotor(env));

  const server = createHealthzServer(pool, log, env.METRICS_WINDOW_MS);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(env.HEALTH_PORT, "0.0.0.0", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : env.HEALTH_PORT;

  let shuttingDown = false;
  const inFlight = new Set<Promise<void>>();

  const reaperTimer = setInterval(() => {
    // Recarrega o comportamento da INSTALAÇÃO no ritmo do reaper:
    carregarComportamentoPorPool(pool, pisoDoComportamentoDoMotor(env)).catch((err: unknown) =>
      log.error("comportamento da instalação: releitura falhou", { error: errMsg(err) }),
    );
    reapExpiredJobs(pool, { visibilityTimeoutMs: env.QUEUE_VISIBILITY_TIMEOUT_MS })
      .then((reaped) => {
        if (reaped.revived + reaped.dead > 0) log.warn("reaper devolveu jobs órfãos", reaped);
      })
      .catch((err: unknown) => log.error("reaper falhou", { error: errMsg(err) }));
    // O AVISO DE LAÇO PARADO (#2505) sai do relógio do reaper, e não do laço:
    // um laço travado não pode ser quem avisa de si mesmo.
    void sincronizarAvisoDoDrain(
      pool,
      prontidaoDoDrainDaIa().parado ? "parado" : "saudavel",
      log,
    );
  }, env.QUEUE_REAPER_INTERVAL_MS);

  // Holds de sessão/saúde: retém jobs de envio de número fora do ar (WORKING é a
  // fonte channel_sessions, mantida pelo webhook do WAHA) — ritmo do reaper serve.
  const holdsTimer = setInterval(() => {
    enforceHolds(pool)
      .then(({ held, released }) => {
        if (held + released > 0) log.info("holds de sessão aplicados", { held, released });
      })
      .catch((err: unknown) => log.error("enforceHolds falhou", { error: errMsg(err) }));
  }, env.QUEUE_REAPER_INTERVAL_MS);

  const loopsAbort = new AbortController();

  // A soneca do laço da fila (#3688). Nasce aqui porque DOIS laços a usam:
  const sonecaDaFila = criarSonecaDaFila({ signal: loopsAbort.signal });

  // Drain do event_log (mesmo banco pós-fusão) — transforma dispatch_requested em
  // jobs. Fase 0 (convergência, spec 2026-07-23):
  if (env.AGENT_DISPATCH_CONSUMER === "native") {
    log.warn(
      "AGENT_DISPATCH_CONSUMER=native é OBSOLETO (Fase 0) — o drain do engine é o único consumidor; valor ignorado",
      {},
    );
  }
  const drainLoop = runDrainLoop(
    pool,
    {
      batchSize: env.CRM_DRAIN_BATCH_SIZE,
      intervalMs: env.CRM_DRAIN_INTERVAL_MS,
      idleIntervalMs: env.CRM_DRAIN_IDLE_INTERVAL_MS,
      debounceMs: env.INBOUND_DEBOUNCE_MS,
      reapTimeoutMs: env.CRM_EVENT_REAP_TIMEOUT_MS,
      allowlistTtlMs: env.AI_ALLOWLIST_TTL_DAYS * 24 * 60 * 60 * 1000,
      // Quem corta a soneca do laço da fila quando um turno nasce (#3688).
      acordarFila: () => sonecaDaFila.acordar(),
    },
    log,
    loopsAbort.signal,
  );

  // Handlers do event_log (mídia, branding, follow-up…) no ritmo do worker.
  // Antes disto eles só rodavam pelo cron `event-log-drain`, 1×/min:
  const eventLogLoop = runEventLogDrainLoop(
    {
      intervalMs: env.EVENT_LOG_DRAIN_INTERVAL_MS,
      idleIntervalMs: env.EVENT_LOG_DRAIN_IDLE_INTERVAL_MS,
      idleMaxMs: env.EVENT_LOG_DRAIN_IDLE_MAX_INTERVAL_MS,
      staleSweepMs: env.EVENT_LOG_DRAIN_STALE_SWEEP_MS,
      batchSize: env.EVENT_LOG_DRAIN_BATCH_SIZE,
    },
    log,
    loopsAbort.signal,
  );

  // Watchdog de sessão (4A-2): reconcilia channel_sessions×WAHA + redrive de
  // queued. Liga só com as credenciais do WAHA no env (sem elas: warn + off).
  const sessionWatchdogLoop =
    env.WAHA_API_BASE_URL !== undefined && env.WAHA_API_KEY !== undefined
      ? runSessionWatchdogLoop(
          pool,
          {
            wahaBaseUrl: env.WAHA_API_BASE_URL,
            wahaApiKey: env.WAHA_API_KEY,
            intervalMs: env.WATCHDOG_INTERVAL_MS,
            redriveMinAgeMs: env.WATCHDOG_REDRIVE_MIN_AGE_MS,
            redriveBatchSize: env.WATCHDOG_REDRIVE_BATCH_SIZE,
            redriveSpacingMs: env.WATCHDOG_REDRIVE_SPACING_MS,
          },
          log,
          loopsAbort.signal,
        )
      : (log.warn("watchdog de sessão OFF — WAHA_API_BASE_URL/WAHA_API_KEY ausentes no env", {}),
        Promise.resolve());

  // Ponte de eventos WaCalls (spec 18, §4.2) — chamada de voz, opt-in por
  // org. Sem a env, fica OFF:
  const voiceCallsBridgeLoop =
    env.WACALLS_API_BASE_URL !== undefined && env.WACALLS_API_TOKEN !== undefined
      ? runVoiceCallsBridgeLoop(
          pool,
          {
            baseUrl: env.WACALLS_API_BASE_URL,
            apiToken: env.WACALLS_API_TOKEN,
            maxBackoffMs: env.WACALLS_BRIDGE_MAX_BACKOFF_MS,
          },
          log,
          loopsAbort.signal,
        )
      : (log.info('ponte WaCalls OFF — endereço ou credencial ausente no env', {}), Promise.resolve());

  // Circuito de saúde do número (block/response rate → hold).
  const healthLoop = runHealthLoop(
    pool,
    { intervalMs: env.NUMBER_HEALTH_INTERVAL_MS },
    log,
    loopsAbort.signal,
  );

  // Flywheel agendado (4B): judge→distiller periódico sobre turnos reais.
  // Precisa da camada LLM; sem intervalo (0) fica OFF.
  const flywheelLoop =
    env.FLYWHEEL_INTERVAL_MS > 0
      ? runFlywheelLoop(
          pool,
          llmEdgeConfigFromEnv(env),
          { intervalMs: env.FLYWHEEL_INTERVAL_MS, limit: env.FLYWHEEL_BATCH_LIMIT, log },
          loopsAbort.signal,
        )
      : Promise.resolve();

  // Cron persistente por contato (follow-up) — só enfileira em job_queue.
  const cronLoop = runCronLoop(
    pool,
    {
      intervalMs: env.CRON_TICK_INTERVAL_MS,
      batchSize: env.CRON_BATCH_SIZE,
      staggerWindowMs: env.CRON_STAGGER_WINDOW_MS,
      retryBaseMs: env.CRON_RETRY_BASE_MS,
    },
    log,
    loopsAbort.signal,
  );

  const cacheAlertKnobs: CacheAlertKnobs = {
    windowMs: env.METRICS_WINDOW_MS,
    cacheHitAlertThreshold: env.CACHE_HIT_ALERT_THRESHOLD,
    cacheHitAlertMinRuns: env.CACHE_HIT_ALERT_MIN_RUNS,
  };

  const runJob = async (job: JobRow): Promise<void> => {
    try {
      const handler = handlers.get(job.kind);
      if (!handler) {
        throw new Error(`no handler registered for kind=${job.kind}`);
      }
      // Entrega transacional liquida estado do compromisso + job na mesma RPC cercada.
      if (job.kind === "transactional_delivery" || job.kind === "approved_reply") {
        await handler(job, pool, { workerId });
        return;
      }
      // Voltou de uma espera de saldo (`espera-de-saldo.ts`): se, enquanto a IA
      // esperava, alguém do nosso lado já respondeu o cliente, não há o que …
      if (esperouPorSaldo(job) && (await jaNaoHaOQueResponder(pool, job))) {
        await completeJob(pool, job.id, workerId, undefined, claimOfJob(job)?.acquired_at);
        log.info("job encerrado: a conversa foi respondida enquanto a IA esperava saldo", {
          job_id: job.id,
          kind: job.kind,
        });
        return;
      }
      await withServiceJob(pool, job, () => handler(job, pool, { workerId }));
      await completeJob(pool, job.id, workerId, undefined, claimOfJob(job)?.acquired_at);
      log.info("job concluído", { job_id: job.id, kind: job.kind });
      if (esperouPorSaldo(job)) {
        try {
          await encerrarAvisoDeFaltaDeSaldo(pool, job.organization_id);
        } catch (avisoErr) {
          log.error("aviso de falta de saldo não foi encerrado", { job_id: job.id, error: errMsg(avisoErr) });
        }
      }
      try {
        const llmCalls = await recordRunMetrics(pool, job);
        if (llmCalls > 0) {
          await evaluateCacheHitAlert(pool, job.organization_id, cacheAlertKnobs);
        }
      } catch (metricsErr) {
        log.error("métricas do run não registradas", { job_id: job.id, error: errMsg(metricsErr) });
      }
    } catch (err) {
      if (job.kind === "transactional_delivery" || job.kind === "approved_reply") {
        // O consumer é dono do settle atômico; falha de armazenamento ou claim
        // ausente deixa a aquisição ao reaper, sem fallback por locked_by.
        log.error("entrega transacional aguarda recuperação da fila", {
          job_id: job.id,
          code:
            err instanceof StaleServiceBoundaryError
              ? "claim_missing_or_stale"
              : "settle_unavailable",
        });
        return;
      }
      if (err instanceof AgendaDeferredError && err.protection.motivo !== "leitura_indisponivel") {
        await pool.query(
          "update job_queue set status='pending',run_after=$4,locked_by=null,locked_at=null,attempts=greatest(attempts-1,0),last_error=$5 where id=$1 and organization_id=$2 and locked_by=$3 and status='running' and locked_at=$6",
          [
            job.id,
            job.organization_id,
            workerId,
            err.protection.reavaliar_em,
            err.message,
            claimOfJob(job)?.acquired_at ?? null,
          ],
        );
        return;
      }
      // Conta do provedor sem crédito: a resposta espera a recarga, sem gastar
      // tentativa, até o teto de `espera-de-saldo.ts` — e a Central diz a causa. …
      if (deveEsperarSaldo(job, err)) {
        log.warn("provedor de IA sem saldo — resposta esperando a recarga", {
          job_id: job.id,
          kind: job.kind,
          error: errMsg(err),
        });
        try {
          await avisarFaltaDeSaldo(pool, job.organization_id, err);
        } catch (avisoErr) {
          log.error("aviso de falta de saldo não entrou na Central", { job_id: job.id, error: errMsg(avisoErr) });
        }
        try {
          await adiarAteORecarregar(pool, job, workerId, err, claimOfJob(job)?.acquired_at);
        } catch (adiarErr) {
          log.error("espera de saldo indisponível — lease expira via reaper", {
            job_id: job.id,
            error: errMsg(adiarErr),
          });
          Sentry.captureException(adiarErr);
        }
        return;
      }
      const terminal = err instanceof StaleServiceBoundaryError || ehVetoPermanenteDeNegocio(err);
      // `warn`, não `error`: veto de negócio é o sistema funcionando como
      // configurado. Rotulá-lo de erro treina quem opera a ignorar o painel.
      if (terminal) {
        log.warn("job cancelado por veto permanente de negócio", {
          job_id: job.id,
          kind: job.kind,
          error: errMsg(err),
        });
      } else {
        log.error("job falhou", { job_id: job.id, kind: job.kind, error: errMsg(err) });
        // Só o caminho não-terminal: veto de negócio (acima) é o sistema
        // funcionando como configurado, não um incidente — mandar isso pro …
        Sentry.captureException(err);
      }
      try {
        await disporJobAposFalha(pool, job, workerId, err, terminal, log);
      } catch (failErr) {
        log.error("disposição do job indisponível — lease expira via reaper", {
          job_id: job.id,
          error: errMsg(failErr),
        });
        // Falha dupla: o job falhou E a fila não conseguiu registrar a falha
        // (banco fora do ar, tipicamente).
        Sentry.captureException(failErr);
      }
    }
  };

  const workerLoop = rodarLoopDaFila<JobRow>({
    relogio: () => faltaParaOProximoJob(pool),
    claimar: () => claimJobs(pool, { workerId, maxConcurrency: env.QUEUE_MAX_CONCURRENCY }),
    aoClaimar: (jobs) => {
      for (const job of jobs) {
        const running = runJob(job);
        inFlight.add(running);
        void running.finally(() => inFlight.delete(running));
      }
    },
    // O `{ signal }` (dentro da soneca) é o que faz o `docker stop` não esperar a
    // espera inteira — e é por isso que `rodarLoopDaFila` trata a rejeição em vez …
    soneca: sonecaDaFila,
    deveParar: () => shuttingDown,
    intervalos: {
      ociosoMs: env.QUEUE_POLL_INTERVAL_MS,
      retryMs: env.QUEUE_CLAIM_RETRY_INTERVAL_MS,
      ociosoMaxMs: env.QUEUE_IDLE_MAX_INTERVAL_MS,
    },
    log,
  });

  let resolveStopped!: () => void;
  const stopped = new Promise<void>((resolve) => {
    resolveStopped = resolve;
  });

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    // (#2823) O prazo TOTAL arma no SINAL e cobre laços, drain e pool.
    const fim = await desligarNoPrazo({
      prazoMs: env.SHUTDOWN_GRACE_MS,
      sinal: signal,
      emVoo: () => inFlight.size,
      aoSinal: () => {
        clearInterval(reaperTimer);
        clearInterval(holdsTimer);
        server.close();
        server.closeIdleConnections();
        loopsAbort.abort();
      },
      // A ORDEM importa: os laços param de claimar antes de o drain ser
      // aguardado, e um claim já iniciado termina dentro de `workerLoop` (não …
      encerrar: async () => {
        await Promise.all([
          drainLoop,
          eventLogLoop,
          healthLoop,
          cronLoop,
          sessionWatchdogLoop,
          flywheelLoop,
          voiceCallsBridgeLoop,
        ]);
        await workerLoop;
        await Promise.all([...inFlight]);
        await pool.end();
      },
      log,
    });
    if (fim === "prazo-estourado") {
      process.exit(1);
    }
    resolveStopped();
  };
  process.once("SIGTERM", (signal) => void shutdown(signal));
  process.once("SIGINT", (signal) => void shutdown(signal));

  // A linha que a Fase 0 exige ver: worker conectado ao Supabase, schema ok, pronto.
  log.info("agent-engine pronto", {
    worker_id: workerId,
    healthz_port: port,
    max_concurrency: env.QUEUE_MAX_CONCURRENCY,
    poll_ocioso_ms: env.QUEUE_POLL_INTERVAL_MS,
    // Igual ao piso = recuo desligado (o default, doc 242).
    poll_ocioso_teto_ms: env.QUEUE_IDLE_MAX_INTERVAL_MS ?? env.QUEUE_POLL_INTERVAL_MS,
    claim_retry_ms: env.QUEUE_CLAIM_RETRY_INTERVAL_MS,
  });
  // Acima de 10 s a espera ociosa passa do idleTimeoutMillis do pool (10 s, o
  // default do pg):
  if (env.QUEUE_POLL_INTERVAL_MS >= 10_000) {
    log.warn(
      "QUEUE_POLL_INTERVAL_MS ≥ 10s — cada rodada ociosa reconecta ao banco e gasta MAIS que um valor menor",
      {
        poll_ocioso_ms: env.QUEUE_POLL_INTERVAL_MS,
      },
    );
  }
  // Teto abaixo do piso (#3878): o laço grampeia no piso — recuo nunca acelera —
  // mas o operador precisa saber que o valor que ele escreveu não está em vigor. …
  if (
    env.QUEUE_IDLE_MAX_INTERVAL_MS !== undefined &&
    env.QUEUE_IDLE_MAX_INTERVAL_MS < env.QUEUE_POLL_INTERVAL_MS
  ) {
    log.warn(
      "QUEUE_IDLE_MAX_INTERVAL_MS abaixo de QUEUE_POLL_INTERVAL_MS — o piso manda: o recuo não acelera a fila",
      {
        poll_ocioso_ms: env.QUEUE_POLL_INTERVAL_MS,
        poll_ocioso_teto_ms: env.QUEUE_IDLE_MAX_INTERVAL_MS,
      },
    );
  }
  await stopped;
}

export async function main(): Promise<void> {
  const env = loadEnv();
  const log = createLogger();
  const handlers = new Map<JobKind, JobHandler>();
  const turnDeps: FollowupTurnDeps = {
    crmCfg: crmEdgeConfigFromEnv({
      SUPABASE_URL: urlDoSupabaseNoServidor(env.SUPABASE_SERVER_URL, env.NEXT_PUBLIC_SUPABASE_URL),
      SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY,
    }),
    llmCfg: llmEdgeConfigFromEnv(env),
    knobs: turnKnobsFromEnv(env),
    log,
    // Onda 5 (Task 5.1): fecha o turno dirigido por fluxo de volta no enrollment —
    // o worker fala pg puro (nunca Supabase client), então usa o adapter pg de …
    completeFollowupTurn: (
      pool,
      { organizationId, enrollmentId, nodeId, jobId, jobClaim, result },
    ) =>
      completeTurnForEnrollment(
        createPgAdminClient(pool),
        organizationId,
        enrollmentId,
        nodeId,
        result,
        undefined,
        jobId,
        jobClaim,
      ),
  };
  handlers.set("approved_reply", createApprovedReplyHandler(turnDeps));
  handlers.set("transactional_delivery", createMeetDeliveryHandler(turnDeps));
  handlers.set("inbound_turn", createInboundTurnHandler(turnDeps));
  handlers.set("followup_turn", createFollowupTurnHandler(turnDeps));
  handlers.set("case_reply_turn", createCaseReplyTurnHandler(turnDeps));
  // Spec 16 §3.2 — o papel OPERADOR. Registrado sempre; quem decide se ele age é
  // `operator_enabled` na versão publicada (default false), lido a cada job.
  handlers.set("operator_turn", createOperatorTurnHandler(turnDeps));
  // Histórico importado: só checkpoint/BANT/score. O handler não recebe
  // adapter de canal nem tools, portanto não tem por onde falar com o cliente.
  handlers.set("history_analysis", createHistoryAnalysisHandler(turnDeps));
  await startWorker(env, handlers, log);
}

// tsx roda este arquivo como entrypoint direto.
main().catch((err: unknown) => {
  process.stderr.write(`boot falhou: ${errMsg(err)}\n`);
  Sentry.captureException(err);
  // `captureException` só enfileira — sem o flush, o `process.exit` teria boa
  // chance de matar o processo antes do envio sair (é exatamente o cenário …
  void Sentry.flush(2000).finally(() => process.exit(1));
});
