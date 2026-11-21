/**
 * Validação Zod do env do WORKER (agent-engine) — lança no startup se faltar
 * variável crítica. Pós-fusão:
 */
import { z } from 'zod';

import {
  RETORNO_MAX_AHEAD_MS_PADRAO,
  RETORNO_MIN_AHEAD_MS_PADRAO,
  RETORNO_STAGGER_WINDOW_MS_PADRAO,
} from '@/lib/followup/janela';
import { esforcoDeRaciocinioOpenAI } from '@/lib/agent-engine/edge/llm/providers';
import { intervaloDoPollingDoEnv, tetoDoRecuoDoEnv } from '@/lib/agent-engine/queue/recuo';

/** Aviso de env inválida que NÃO derruba o boot (#3878, sugestão 1). */
const avisoDeEnv = (mensagem: string): void => {
  console.warn(mensagem);
};


const envSchema = z.object({
  // Postgres do Supabase (connection string — Settings → Database). O motor usa
  // `pg` direto: FOR UPDATE SKIP LOCKED, advisory locks, FTS.
  SUPABASE_DB_URL: z.string().url(),
  // Supabase API — os handlers do app (sendMessageHandler) exigem o client
  // service-role. Mesmos valores do .env.local do app.
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  // Endereço do Supabase PARA O WORKER, e só para ele (issue #1082). Vazio =
  // vale a pública acima, que é o estado de toda instalação existente.
  SUPABASE_SERVER_URL: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  // Chave LLM de plataforma (fallback quando a org não tem BYOK em
  // ai_provider_credentials). Opcional no boot:
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  // A irmã da de cima, e ela faltava aqui. O instalador coleta OPENAI_API_KEY, mas
  // sem esta linha ela nunca chegava ao turno do agente:
  OPENAI_API_KEY: z.string().min(1).optional(),
  // A TERCEIRA irmã, e a que mais doía faltar: OpenRouter é a opção **[1]** do
  // menu do instalador, a que ele chama de caminho mais simples.
  OPENROUTER_API_KEY: z.string().min(1).optional(),
  // `AGENT_DEFAULT_MODEL` morava aqui, com `.default('claude-sonnet-4-5')` —
  // um default da Anthropic escrito no schema de ambiente de um produto que …
  DB_POOL_MAX: z.coerce.number().int().positive().optional(),
  // Knobs da fila. (Esta linha já afirmou "documentados no .env.example" quando
  // NENHUMA chave QUEUE_ estava lá — o autor da issue #258 teve de ler o …
  QUEUE_MAX_CONCURRENCY: z.coerce.number().int().positive().default(8),
  QUEUE_VISIBILITY_TIMEOUT_MS: z.coerce.number().int().positive().default(600_000),
  // Porta do /healthz (bind 0.0.0.0 no container; 0 = porta efêmera em teste).
  HEALTH_PORT: z.coerce.number().int().min(0).max(65_535).default(8787),
  // PISO da espera ociosa do laço da fila: com a fila vazia é quanto ele dorme na
  // PRIMEIRA rodada ociosa, e o valor dobra a cada rodada seguinte até …
  QUEUE_POLL_INTERVAL_MS: z
    .string()
    .optional()
    .transform((bruto) =>
      intervaloDoPollingDoEnv(bruto, {
        nome: 'QUEUE_POLL_INTERVAL_MS',
        padraoMs: 2_000,
        avisar: avisoDeEnv,
      }),
    ),
  // TETO do recuo exponencial com a fila VAZIA (issue #3688). OPCIONAL, e
  // ausente = recuo DESLIGADO (a fila vazia dorme sempre o piso, como antes). …
  QUEUE_IDLE_MAX_INTERVAL_MS: z
    .string()
    .optional()
    .transform((bruto) => tetoDoRecuoDoEnv(bruto, { nome: 'QUEUE_IDLE_MAX_INTERVAL_MS', avisar: avisoDeEnv })),
  // Ritmo do "havia trabalho e eu não peguei" — cap QUEUE_MAX_CONCURRENCY cheio ou
  // lane do contato ocupada.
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
  // Ponte de eventos WaCalls (spec 18) — chamada de voz, opt-in por org.
  WACALLS_API_BASE_URL: z.string().url().optional(),
  WACALLS_API_TOKEN: z.string().trim().min(1).optional(),
  WACALLS_BRIDGE_MAX_BACKOFF_MS: z.coerce.number().int().positive().default(30_000),
  // Dono ÚNICO dos eventos ai_agent.dispatch_requested (mesma chave do app):
  // 'engine' (default) = o drain deste worker consome;
  AGENT_DISPATCH_CONSUMER: z.enum(['engine', 'native']).default('engine'),
  // Kill switch do teto de gasto de IA. `on` (ausente = on) não liga nada:
  // respeita o que cada organização escolheu.
  AI_BUDGET_ENFORCEMENT: z.string().min(1).optional(),
  // Modo do gate de disclosure: 'inject' (default conservador) ou 'veto'.
  DISCLOSURE_MODE: z.enum(['inject', 'veto']).default('inject'),
  // Resposta 'queued' (sessão ≠ WORKING): job reagendado com este atraso, SEM
  // consumir attempts.
  SEND_QUEUED_RETRY_MS: z.coerce.number().int().positive().default(300_000),
  // Drain do event_log (mesmo banco pós-fusão) — lote, ritmo e backoff ocioso.
  CRM_DRAIN_BATCH_SIZE: z.coerce.number().int().positive().default(20),
  CRM_DRAIN_INTERVAL_MS: z.coerce.number().int().positive().default(2_000),
  CRM_DRAIN_IDLE_INTERVAL_MS: z.coerce.number().int().positive().default(15_000),
  // Evento 'processing' órfão (crash do worker) volta a 'pending' após isto.
  CRM_EVENT_REAP_TIMEOUT_MS: z.coerce.number().int().positive().default(300_000),
  // Drain dos HANDLERS do event_log (mídia, branding, follow-up…), à parte do
  // CRM_DRAIN_* acima:
  EVENT_LOG_DRAIN_INTERVAL_MS: z.coerce.number().int().positive().default(2_000),
  EVENT_LOG_DRAIN_IDLE_INTERVAL_MS: z.coerce.number().int().positive().default(10_000),
  // Teto do recuo do ocioso (#3693). O laço não fica em 10s para sempre: 10s →
  // 20s → 30s e para aqui.
  EVENT_LOG_DRAIN_IDLE_MAX_INTERVAL_MS: z.coerce.number().int().positive().default(30_000),
  // De quanto em quanto tempo, no MÁXIMO, o laço procura evento preso em
  // `processing`. A varredura procura linhas 10 min atrasadas:
  EVENT_LOG_DRAIN_STALE_SWEEP_MS: z.coerce.number().int().positive().default(60_000),
  EVENT_LOG_DRAIN_BATCH_SIZE: z.coerce.number().int().positive().default(50),
  // Coalescência de rajada inbound: mensagens do MESMO contato dentro desta
  // janela viram UM job (responder em rajada é gatilho de ban). 0 = sem debounce.
  INBOUND_DEBOUNCE_MS: z.coerce.number().int().min(0).default(8_000),
  // Resposta obsoleta: o cliente escreveu de novo enquanto o turno pensava → a
  // resposta desatualizada não sai e o turno seguinte responde a tudo junto …
  RESPOSTA_OBSOLETA_TETO_MS: z.coerce.number().int().min(0).default(120_000),
  // Circuito de saúde do número — ritmo do ticker (block/response rate por número).
  NUMBER_HEALTH_INTERVAL_MS: z.coerce.number().int().positive().default(300_000),
  // Cron persistente por contato — knobs, nunca constantes.
  CRON_TICK_INTERVAL_MS: z.coerce.number().int().positive().default(30_000),
  CRON_STAGGER_WINDOW_MS: z.coerce.number().int().min(0).default(RETORNO_STAGGER_WINDOW_MS_PADRAO),
  CRON_RETRY_BASE_MS: z.coerce.number().int().positive().default(30_000),
  CRON_BATCH_SIZE: z.coerce.number().int().positive().default(100),
  // Janela aceitável do retorno agendado — os DEFAULTS vêm de lib/followup/janela.ts
  // porque o mesmo agendamento é validado aqui (worker) e dentro do Next (a …
  FOLLOWUP_MIN_AHEAD_MS: z.coerce.number().int().positive().default(RETORNO_MIN_AHEAD_MS_PADRAO),
  FOLLOWUP_MAX_AHEAD_MS: z.coerce.number().int().positive().default(RETORNO_MAX_AHEAD_MS_PADRAO),
  // TTL do prefixo estável de prompt cache (doutrina: 1h).
  LLM_CACHE_TTL: z.enum(['5m', '1h']).default('1h'),
  // Raciocínio (thinking) da DeepSeek. O provedor LIGA por default, e o token
  // de raciocínio entra na conta como SAÍDA — medido em produção:
  DEEPSEEK_THINKING: z.enum(['provider', 'disabled']).default('provider'),
  // Pontos de cache e sessão fixa nos Claude pela OpenRouter oficial. Ligado por
  // padrão: vazio, ausente ou `on` liga; `off` desliga.
  OPENROUTER_PROMPT_CACHE: z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().toLowerCase() || undefined : v),
    z.enum(['on', 'off']).optional(),
  ),
  // Esquema das ferramentas no fio: 'on' tira o `pattern` que só repete o
  // `format` (o regex que o zod gera para uuid/data/e-mail). SEM
  LLM_TOOL_SCHEMA_SEM_PADRAO: z.enum(['on', 'off']).optional(),
  // Esforço de raciocínio das chamadas diretas à OpenAI (só modelos o*, gpt-5*,
  // gpt-6*). Opcional;
  OPENAI_REASONING_EFFORT: z
    .string()
    .optional()
    .refine(
      (v) => {
        // `undefined` explícito tem de ser tratado aqui: passado à função, ele
        // acionaria o default dela, que lê `process.env` e não o `source` do loadEnv.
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
  // Payload curado da tool get_lead_context.
  LEAD_CONTEXT_HISTORY_LIMIT: z.coerce.number().int().positive().default(20),
  LEAD_CONTEXT_MAX_TOKENS: z.coerce.number().int().positive().default(1_000),
  // Formato do histórico na abertura do turno: `json` (o de sempre) ou `linhas`
  // (uma linha por mensagem, ~25% menos tokens no histórico).
  LEAD_CONTEXT_HISTORY_FORMAT: z.enum(['json', 'linhas']).default('json'),
  // Memória durável por contato — orçamento fixo do índice de notas.
  LEAD_NOTES_INDEX_MAX_TOKENS: z.coerce.number().int().positive().default(500),
  // Base de conhecimento lida pelo próprio modelo (#4133) — orçamento do ÍNDICE
  // de materiais no sufixo do prompt.
  KNOWLEDGE_INDEX_MAX_TOKENS: z.coerce.number().int().positive().default(600),
  // Recall híbrido das notas (BM25 × vetorial × decay × MMR).
  LEAD_RECALL_HALF_LIFE_DAYS: z.coerce.number().positive().default(30),
  LEAD_RECALL_MMR_LAMBDA: z.coerce.number().min(0).max(1).default(0.7),
  LEAD_RECALL_TOP_K: z.coerce.number().int().positive().default(5),
  LEAD_RECALL_BM25_WEIGHT: z.coerce.number().min(0).default(0.5),
  LEAD_RECALL_VECTOR_WEIGHT: z.coerce.number().min(0).default(0.5),
  // Compaction + flush pré-compaction.
  COMPACTION_TRIGGER_MESSAGES: z.coerce.number().int().positive().default(40),
  COMPACTION_MODEL: z.string().min(1).optional(),
  COMPACTION_TRANSCRIPT_MAX_TOKENS: z.coerce.number().int().positive().default(400),
  // Pruning de tool results antigos.
  PRUNE_TOOL_RESULTS_WINDOW_TURNS: z.coerce.number().int().positive().default(4),
  PRUNE_TOOL_RESULTS_MIN_RESULT_TOKENS: z.coerce.number().int().positive().default(200),
  // Skills situacionais — near-misses viram candidatos ao golden set (curadoria
  // humana).
  GOLDEN_CANDIDATES_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  // Classificadores auxiliares. Sem valor = o modelo econômico do provedor do
  // agente (`PONTOS_DE_TIER_ECONOMICO` em lib/ai/pontos/resolver.ts), com o do …
  STAGE_CLASSIFIER_MODEL: z.string().min(1).optional(),
  JAILBREAK_CLASSIFIER_MODEL: z.string().min(1).optional(),
  // Camada SEMÂNTICA de promessa na cadeia before_send (1 chamada por envio quando on).
  PROMISE_SEMANTIC_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  PROMISE_SEMANTIC_MODEL: z.string().min(1).optional(),
  // Onda 5 (Task 5.1) — modelo auxiliar dos turnos classify/decide_timing do
  // sistema de fluxos de follow-up (sem valor = default da org).
  FOLLOWUP_AI_MODEL: z.string().min(1).optional(),
  // Loop do agente — teto de steps de tool-calls por run.
  AGENT_MAX_STEPS: z.coerce.number().int().positive().default(8),
  // Parada do laço depois do envio que o modelo declara final (só inbound_turn).
  // 'on' (padrão, depois da avaliação do runbook) = para;
  AGENT_STOP_AFTER_FINAL_SEND: z.enum(['off', 'observe', 'on']).default('on'),
  // Teto de mensagens FÍSICAS enviadas ao lead por turno (send_message + send_template
  // somados, bolhas incluídas) — nenhum gate de before-send limita CONTAGEM, só ritmo.
  MAX_SENDS_PER_TURN: z.coerce.number().int().positive().default(3),
  // #4590 — teto de RESPOSTAS automáticas por CONVERSA numa janela. É a trava que faltava
  // quando dois robôs se responderam 216 vezes numa hora:
  TETO_DE_RESPOSTAS_POR_CONVERSA: z.coerce.number().int().positive().default(20),
  TETO_DE_RESPOSTAS_JANELA_MIN: z.coerce.number().int().positive().default(60),
  // Circuit breaker de tools por run.
  TOOL_BREAKER_EXACT_WARN: z.coerce.number().int().positive().default(2),
  TOOL_BREAKER_EXACT_BLOCK: z.coerce.number().int().positive().default(5),
  TOOL_BREAKER_SAME_TOOL_WARN: z.coerce.number().int().positive().default(3),
  TOOL_BREAKER_SAME_TOOL_HALT: z.coerce.number().int().positive().default(8),
  TOOL_BREAKER_NO_PROGRESS_WARN: z.coerce.number().int().positive().default(3),
  TOOL_BREAKER_NO_PROGRESS_BLOCK: z.coerce.number().int().positive().default(5),
  // Observabilidade — janela do /metrics e do alerta de cache hit.
  METRICS_WINDOW_MS: z.coerce.number().int().positive().default(86_400_000),
  CACHE_HIT_ALERT_THRESHOLD: z.coerce.number().min(0).max(1).default(0.4),
  CACHE_HIT_ALERT_MIN_RUNS: z.coerce.number().int().positive().default(20),
  // RAG/embedding das notas (recall vetorial) — opcional; sem chave, só BM25.
  RAG_TOP_K: z.coerce.number().int().positive().default(5),
  RAG_SIMILARITY_THRESHOLD: z.coerce.number().min(0).max(1).default(0.40),
  RAG_MAX_TOKENS: z.coerce.number().int().positive().default(2_000),
  RAG_EMBEDDING_MODEL: z.string().min(1).default('text-embedding-3-small'),
  RAG_EMBEDDING_API_KEY: z.string().min(1).optional(),
  RAG_EMBEDDING_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),
  // Flywheel agendado (4B): rodada judge→distiller sobre turnos reais a cada
  // intervalo. 0 = OFF (só o gatilho manual pnpm flywheel:judge).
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
  // Var VAZIA = ausente (padrão de env files): o template gera `CHAVE=` e o
  // README promete "deixe vazio e cadastre depois na tela" (BYOK) — sem isto …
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
