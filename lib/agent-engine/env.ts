
import { z } from 'zod';

import {
  RETORNO_MAX_AHEAD_MS_PADRAO,
  RETORNO_MIN_AHEAD_MS_PADRAO,
  RETORNO_STAGGER_WINDOW_MS_PADRAO,
} from '@/lib/followup/janela';
import { esforcoDeRaciocinioOpenAI } from '@/lib/agent-engine/edge/llm/providers';
import { intervaloDoPollingDoEnv, tetoDoRecuoDoEnv } from '@/lib/agent-engine/queue/recuo';


const envWarning = (message: string): void => {
  console.warn(message);
};


const envSchema = z.object({


  SUPABASE_DB_URL: z.string().url(),
  // Supabase API — os handlers do app (sendMessageHandler) exigem o client
  // service-role. Mesmos valores do .env.local do app.
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),


  SUPABASE_SERVER_URL: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),


  ANTHROPIC_API_KEY: z.string().min(1).optional(),


  OPENAI_API_KEY: z.string().min(1).optional(),


  OPENROUTER_API_KEY: z.string().min(1).optional(),


  DB_POOL_MAX: z.coerce.number().int().positive().optional(),


  QUEUE_MAX_CONCURRENCY: z.coerce.number().int().positive().default(8),
  QUEUE_VISIBILITY_TIMEOUT_MS: z.coerce.number().int().positive().default(600_000),

  HEALTH_PORT: z.coerce.number().int().min(0).max(65_535).default(8787),


  QUEUE_POLL_INTERVAL_MS: z
    .string()
    .optional()
    .transform((raw) =>
      intervaloDoPollingDoEnv(raw, {
        nome: 'QUEUE_POLL_INTERVAL_MS',
        padraoMs: 2_000,
        avisar: envWarning,
      }),
    ),


  QUEUE_IDLE_MAX_INTERVAL_MS: z
    .string()
    .optional()
    .transform((raw) => tetoDoRecuoDoEnv(raw, { nome: 'QUEUE_IDLE_MAX_INTERVAL_MS', avisar: envWarning })),


  QUEUE_CLAIM_RETRY_INTERVAL_MS: z.coerce.number().int().positive().default(250),
  QUEUE_REAPER_INTERVAL_MS: z.coerce.number().int().positive().default(60_000),
  SHUTDOWN_GRACE_MS: z.coerce.number().int().positive().default(30_000),
  // Watchdog de sessão (Fase 4A-2) — o ÚNICO ponto do engine que fala com o
  // WAHA direto (admin-plane, regra dura nº 4):
  WAHA_API_BASE_URL: z.string().url().optional(),
  WAHA_API_KEY: z.string().min(1).optional(),
  WATCHDOG_INTERVAL_MS: z.coerce.number().int().positive().default(60_000),
  WATCHDOG_REDRIVE_MIN_AGE_MS: z.coerce.number().int().positive().default(30_000),
  WATCHDOG_REDRIVE_BATCH_SIZE: z.coerce.number().int().positive().default(10),
  WATCHDOG_REDRIVE_SPACING_MS: z.coerce.number().int().positive().default(4_000),

  WACALLS_API_BASE_URL: z.string().url().optional(),
  WACALLS_API_TOKEN: z.string().trim().min(1).optional(),
  WACALLS_BRIDGE_MAX_BACKOFF_MS: z.coerce.number().int().positive().default(30_000),


  AGENT_DISPATCH_CONSUMER: z.enum(['engine', 'native']).default('engine'),


  AI_BUDGET_ENFORCEMENT: z.string().min(1).optional(),

  DISCLOSURE_MODE: z.enum(['inject', 'veto']).default('inject'),


  SEND_QUEUED_RETRY_MS: z.coerce.number().int().positive().default(300_000),

  CRM_DRAIN_BATCH_SIZE: z.coerce.number().int().positive().default(20),
  CRM_DRAIN_INTERVAL_MS: z.coerce.number().int().positive().default(2_000),
  CRM_DRAIN_IDLE_INTERVAL_MS: z.coerce.number().int().positive().default(15_000),

  CRM_EVENT_REAP_TIMEOUT_MS: z.coerce.number().int().positive().default(300_000),


  EVENT_LOG_DRAIN_INTERVAL_MS: z.coerce.number().int().positive().default(2_000),
  EVENT_LOG_DRAIN_IDLE_INTERVAL_MS: z.coerce.number().int().positive().default(10_000),


  EVENT_LOG_DRAIN_IDLE_MAX_INTERVAL_MS: z.coerce.number().int().positive().default(30_000),


  EVENT_LOG_DRAIN_STALE_SWEEP_MS: z.coerce.number().int().positive().default(60_000),
  EVENT_LOG_DRAIN_BATCH_SIZE: z.coerce.number().int().positive().default(50),


  INBOUND_DEBOUNCE_MS: z.coerce.number().int().min(0).default(8_000),


  RESPOSTA_OBSOLETA_TETO_MS: z.coerce.number().int().min(0).default(120_000),

  NUMBER_HEALTH_INTERVAL_MS: z.coerce.number().int().positive().default(300_000),

  CRON_TICK_INTERVAL_MS: z.coerce.number().int().positive().default(30_000),
  CRON_STAGGER_WINDOW_MS: z.coerce.number().int().min(0).default(RETORNO_STAGGER_WINDOW_MS_PADRAO),
  CRON_RETRY_BASE_MS: z.coerce.number().int().positive().default(30_000),
  CRON_BATCH_SIZE: z.coerce.number().int().positive().default(100),


  FOLLOWUP_MIN_AHEAD_MS: z.coerce.number().int().positive().default(RETORNO_MIN_AHEAD_MS_PADRAO),
  FOLLOWUP_MAX_AHEAD_MS: z.coerce.number().int().positive().default(RETORNO_MAX_AHEAD_MS_PADRAO),

  LLM_CACHE_TTL: z.enum(['5m', '1h']).default('1h'),


  DEEPSEEK_THINKING: z.enum(['provider', 'disabled']).default('provider'),


  OPENROUTER_PROMPT_CACHE: z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().toLowerCase() || undefined : v),
    z.enum(['on', 'off']).optional(),
  ),


  LLM_TOOL_SCHEMA_SEM_PADRAO: z.enum(['on', 'off']).optional(),


  OPENAI_REASONING_EFFORT: z
    .string()
    .optional()
    .refine(
      (v) => {


        if (v === undefined) return true;
        try {
          esforcoDeRaciocinioOpenAI(v);
          return true;
        } catch {
          return false;
        }
      },
      'use none | minimal | low | medium | high | xhigh (ou deixe vazio)',
    ),

  LEAD_CONTEXT_HISTORY_LIMIT: z.coerce.number().int().positive().default(20),
  LEAD_CONTEXT_MAX_TOKENS: z.coerce.number().int().positive().default(1_000),


  LEAD_CONTEXT_HISTORY_FORMAT: z.enum(['json', 'linhas']).default('json'),

  LEAD_NOTES_INDEX_MAX_TOKENS: z.coerce.number().int().positive().default(500),


  KNOWLEDGE_INDEX_MAX_TOKENS: z.coerce.number().int().positive().default(600),

  LEAD_RECALL_HALF_LIFE_DAYS: z.coerce.number().positive().default(30),
  LEAD_RECALL_MMR_LAMBDA: z.coerce.number().min(0).max(1).default(0.7),
  LEAD_RECALL_TOP_K: z.coerce.number().int().positive().default(5),
  LEAD_RECALL_BM25_WEIGHT: z.coerce.number().min(0).default(0.5),
  LEAD_RECALL_VECTOR_WEIGHT: z.coerce.number().min(0).default(0.5),

  COMPACTION_TRIGGER_MESSAGES: z.coerce.number().int().positive().default(40),
  COMPACTION_MODEL: z.string().min(1).optional(),
  COMPACTION_TRANSCRIPT_MAX_TOKENS: z.coerce.number().int().positive().default(400),

  PRUNE_TOOL_RESULTS_WINDOW_TURNS: z.coerce.number().int().positive().default(4),
  PRUNE_TOOL_RESULTS_MIN_RESULT_TOKENS: z.coerce.number().int().positive().default(200),


  GOLDEN_CANDIDATES_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),


  STAGE_CLASSIFIER_MODEL: z.string().min(1).optional(),
  JAILBREAK_CLASSIFIER_MODEL: z.string().min(1).optional(),

  PROMISE_SEMANTIC_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  PROMISE_SEMANTIC_MODEL: z.string().min(1).optional(),


  FOLLOWUP_AI_MODEL: z.string().min(1).optional(),

  AGENT_MAX_STEPS: z.coerce.number().int().positive().default(8),


  AGENT_STOP_AFTER_FINAL_SEND: z.enum(['off', 'observe', 'on']).default('on'),


  MAX_SENDS_PER_TURN: z.coerce.number().int().positive().default(3),


  TETO_DE_RESPOSTAS_POR_CONVERSA: z.coerce.number().int().positive().default(20),
  TETO_DE_RESPOSTAS_JANELA_MIN: z.coerce.number().int().positive().default(60),

  TOOL_BREAKER_EXACT_WARN: z.coerce.number().int().positive().default(2),
  TOOL_BREAKER_EXACT_BLOCK: z.coerce.number().int().positive().default(5),
  TOOL_BREAKER_SAME_TOOL_WARN: z.coerce.number().int().positive().default(3),
  TOOL_BREAKER_SAME_TOOL_HALT: z.coerce.number().int().positive().default(8),
  TOOL_BREAKER_NO_PROGRESS_WARN: z.coerce.number().int().positive().default(3),
  TOOL_BREAKER_NO_PROGRESS_BLOCK: z.coerce.number().int().positive().default(5),

  METRICS_WINDOW_MS: z.coerce.number().int().positive().default(86_400_000),
  CACHE_HIT_ALERT_THRESHOLD: z.coerce.number().min(0).max(1).default(0.4),
  CACHE_HIT_ALERT_MIN_RUNS: z.coerce.number().int().positive().default(20),

  RAG_TOP_K: z.coerce.number().int().positive().default(5),
  RAG_SIMILARITY_THRESHOLD: z.coerce.number().min(0).max(1).default(0.40),
  RAG_MAX_TOKENS: z.coerce.number().int().positive().default(2_000),
  RAG_EMBEDDING_MODEL: z.string().min(1).default('text-embedding-3-small'),
  RAG_EMBEDDING_API_KEY: z.string().min(1).optional(),
  RAG_EMBEDDING_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),


  FLYWHEEL_INTERVAL_MS: z.coerce.number().int().min(0).default(21_600_000),
  FLYWHEEL_BATCH_LIMIT: z.coerce.number().int().positive().default(10),
  // Contenção de egress — hosts EXTRA além do Supabase/WAHA (CSV). Fail-closed.
  EGRESS_EXTRA_ALLOWED_HOSTS: z.string().optional(),
  // Elegibilidade da IA (gate opt-in `channel_sessions.metadata.ai_gate=allowlist`):
  // janela de validade da autorização de um contato.
  AI_ALLOWLIST_TTL_DAYS: z.coerce.number().int().positive().default(21),
});

export type Env = z.infer<typeof envSchema>;

/**
 * O erro lista SÓ os nomes das variáveis inválidas — nunca valores
 * (SUPABASE_DB_URL carrega credencial; credencial fora de log).
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {


  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, v]) => v !== ''),
  ) as NodeJS.ProcessEnv;
  const parsed = envSchema.safeParse(cleaned);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')))];
    throw new Error(`invalid env — check in .env: ${names.join(', ')}`);
  }
  return parsed.data;
}
