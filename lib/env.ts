
import { z } from "zod";

import { MAX_RETENTION_DAYS } from "@/lib/retention/politica";

const isProd = process.env.NODE_ENV === "production";

/**
 * Durante `next build` (NEXT_PHASE=phase-production-build) os segredos de runtime
 * ainda não existem — só as NEXT_PUBLIC_* são embutidas no bundle.
 */
const isBuildPhase = process.env.NEXT_PHASE === "phase-production-build";

const required = (name: string) =>
  isProd
    ? z.string().min(1, `${name} is required in production`)
    : z.string().default("");

const requiredAlways = (name: string) => z.string().min(1, `${name} is required`);

const diasDeRetencao = (nameLocal: string, defaultLocal: number) =>
  z.coerce
    .number()
    .int()
    .positive()
    .default(defaultLocal)
    .catch(({ error }) => {
      console.warn(
        `[env] ${nameLocal} inválida (${JSON.stringify(process.env[nameLocal])}) — usando o padrão ${defaultLocal} dias. ` +
          `Só número inteiro maior que zero vale aqui; "0" não desliga a poda. ` +
          `(${error.issues[0]?.message ?? "valor recusado"})`,
      );
      return defaultLocal;
    })
    .transform((value) => {
      if (value > MAX_RETENTION_DAYS) {
        console.warn(
          `[env] ${nameLocal}=${value} está acima do teto de ${MAX_RETENTION_DAYS} dias — usando ${MAX_RETENTION_DAYS}.`,
        );
        return MAX_RETENTION_DAYS;
      }
      return value;
    });

const schema = z.object({
  // Node
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  NEXT_PUBLIC_SUPABASE_URL: requiredAlways("NEXT_PUBLIC_SUPABASE_URL").url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: requiredAlways("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  SUPABASE_SERVICE_ROLE_KEY: requiredAlways("SUPABASE_SERVICE_ROLE_KEY"),
  SUPABASE_SERVER_URL: z.string().optional().default(""),

  INTERNAL_SECRET: required("INTERNAL_SECRET"),
  /** Optional dedicated secret for cron endpoints (S-06.07 onwards). */
  INTERNAL_CRON_SECRET: z.string().optional().default(""),
  /**
   * Segredo do DONO DA INSTALAÇÃO para `POST /api/v1/tenants/provision` (um
   * sistema externo cria organizações).
   */
  TENANT_PROVISIONING_SECRET: z.string().optional().default(""),

  EXTENSIONS_LOCAL_CATALOG_ORIGIN: z.string().optional().default(""),

  WEBHOOK_LOG_BODY_RETENTION_DAYS: diasDeRetencao("WEBHOOK_LOG_BODY_RETENTION_DAYS", 7),
  WEBHOOK_LOG_ROW_RETENTION_DAYS: diasDeRetencao("WEBHOOK_LOG_ROW_RETENTION_DAYS", 90),
  LEAD_CAPTURE_RETENTION_DAYS: z.string().optional().default(""),

  // Encryption keys (pgcrypto)
  CPF_ENCRYPTION_KEY: required("CPF_ENCRYPTION_KEY"),
  NUVEMSHOP_OAUTH_ENCRYPTION_KEY: z.string().optional().default(""),
  WAHA_BYO_ENCRYPTION_KEY: required("WAHA_BYO_ENCRYPTION_KEY"),
  AI_CRED_AES_KEY: required("AI_CRED_AES_KEY"),

  SUPABASE_DB_URL: required("SUPABASE_DB_URL"),
  SUPABASE_DB_ADMIN_URL: z.string().optional().default(""),

  // WAHA
  WAHA_API_BASE_URL: required("WAHA_API_BASE_URL"),
  WAHA_API_KEY: required("WAHA_API_KEY"),
  WAHA_WEBHOOK_BASE_URL: required("WAHA_WEBHOOK_BASE_URL"),
  // Segredo com que o WAHA assina os webhooks. O compose já o entrega ao
  // contêiner do WAHA;
  WAHA_HMAC_SECRET: z.string().optional().default(""),
  WAHA_WEBHOOK_REQUIRE_SIGNATURE: z.string().optional().default("false"),

  WACALLS_API_BASE_URL: z.string().optional().default(""),
  WACALLS_API_TOKEN: z.string().optional().default(""),

  PROSPECTING_LOCAL_HTTP_URL: z.string().optional().default(""),

  JITSI_SERVER_URL: z
    .string()
    .optional()
    .default("")
    .refine((v) => v.trim() === "" || /^https?:\/\/\S+$/i.test(v.trim()), {
      message: "must be an http(s) URL like https://meet.jit.si",
    })
    .catch(({ error }) => {
      console.warn(
        `[env] JITSI_SERVER_URL inválida (${JSON.stringify(process.env.JITSI_SERVER_URL)}) — videochamada DESLIGADA. ` +
          `Ela vira o link da sala no botão "Vídeo", então só http(s) vale (ex.: https://meet.jit.si). ` +
          `(${error.issues[0]?.message ?? "valor recusado"})`,
      );
      return "";
    }),

  DATAFY_ENABLED: z.string().optional().default(""),

  ZERNIO_PLATFORM_API_KEY: z.string().optional().default(""),

  // Upstash Redis
  UPSTASH_REDIS_REST_URL: required("UPSTASH_REDIS_REST_URL"),
  UPSTASH_REDIS_REST_TOKEN: required("UPSTASH_REDIS_REST_TOKEN"),

  // AI providers — env-gated. Worker no-ops with skip="ai_gateway_key_missing"
  // when AI_GATEWAY_API_KEY is absent, so production boot must not be fatal.
  AI_GATEWAY_API_KEY: z.string().optional().default(""),
  AI_GATEWAY_BASE_URL: z.string().optional().default(""),
  OPENROUTER_API_KEY: z.string().optional().default(""),
  OPENROUTER_BASE_URL: z.string().optional().default(""),
  OPENROUTER_APP_URL: z.string().optional().default(""),
  OPENROUTER_APP_TITLE: z.string().optional().default(""),
  VERCEL_AI_GATEWAY_URL: z.string().optional().default(""),
  ANTHROPIC_API_KEY: z.string().optional().default(""),
  OPENAI_API_KEY: z.string().optional().default(""),
  OPENAI_REASONING_EFFORT: z.string().optional().default(""),
  OPENROUTER_PROMPT_CACHE: z.string().optional().default(""),
  TRANSCRIPTION_API_KEY: z.string().optional().default(""),
  TRANSCRIPTION_BASE_URL: z.string().optional().default(""),
  TRANSCRIPTION_MODEL: z.string().optional().default(""),
  TRANSCRIPTION_LANGUAGES: z.string().optional().default(""),
  MEDIA_VISION_WITHOUT_READER: z.string().optional().default("defer"),
  JEV_API_BASE_URL: z.string().optional().default(""),
  // Endereço de TESTE da API do provedor de cobrança. Existe só para o dublê
  // do e2e (tests/e2e/fixtures/provedor-de-cobranca.ts, porta 3995).
  COBRANCA_API_BASE_URL_TESTE: z.string().optional().default(""),
  IA_DESTINOS_INTERNOS_PERMITIDOS: z.string().optional().default(""),

  AGENT_DISPATCH_CONSUMER: z.enum(["engine", "native"]).optional().default("engine"),

  EVENT_LOG_WORKER_DRAINS: z.string().optional().default(""),

  AI_BUDGET_ENFORCEMENT: z.string().optional().default("on"),

  DISCLOSURE_MODE: z.string().optional(),
  PROMISE_SEMANTIC_ENABLED: z.string().optional(),


  INTERNAL_AGENT_RUN_STUB: z
    .enum(["true", "false"])
    .optional()
    .default("false")
    .transform((v) => v === "true"),

  // Sentry
  SENTRY_DSN: z.string().optional().default(""),

  RESEND_API_KEY: z.string().optional().default(""),
  RESEND_FROM_EMAIL: z.string().optional().default(""),

  CADENCIA_LIMITE_EMAILS_POR_DIA: z.coerce.number().int().min(1).max(10_000).optional().default(60),
  SMTP_HOST: z.string().optional().default(""),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional().default(587),
  SMTP_SECURITY: z.enum(["starttls", "tls", "none"]).optional().default("starttls"),
  SMTP_USERNAME: z.string().optional().default(""),
  SMTP_PASSWORD: z.string().optional().default(""),
  SMTP_FROM_EMAIL: z.string().optional().default(""),
  SMTP_FROM_NAME: z.string().optional().default(""),

  SUPPORT_EMAIL: z.string().optional().default(""),

  // EPIC-11 Impersonate cookie HMAC secret. Optional at boot (route returns
  // 503 at runtime if missing/short);
  IMPERSONATE_COOKIE_SECRET: z.string().optional().default(""),

  JOB_QUEUE_RETENTION_DAYS: z.string().optional().default(""),
  AUDIT_LOG_RETENTION_DAYS: z.string().optional().default(""),
  CASE_CHAT_RETENTION_DAYS: z.string().optional().default(""),
  PASSAGEM_RETENTION_DAYS: z.string().optional().default(""),
  CASE_ALERT_RETENTION_DAYS: z.string().optional().default(""),
  PROSPECCAO_RETENTION_DAYS: z.string().optional().default(""),
  JEV_OBSERVACOES_RETENTION_DAYS: z.string().optional().default(""),
  DRAFT_RETENTION_DAYS: z.string().optional().default(""),
  GOLDEN_CANDIDATES_RETENTION_DAYS: z.string().optional().default(""),
  AI_TELEMETRY_RETENTION_DAYS: z.string().optional().default(""),
  PACING_LEDGER_RETENTION_DAYS: z.string().optional().default(""),
  OUTBOUND_COPIES_RETENTION_DAYS: z.string().optional().default(""),
  LEAD_CHECKPOINT_RETENTION_DAYS: z.string().optional().default(""),

  // LGPD export (S-08.04)
  LGPD_SIGNING_KEY: z.string().optional().default(""),
  LGPD_EXPORT_EXPIRES_HOURS: z.string().optional().default("72"),
  LGPD_DPO_EMAIL: z.string().optional().default(""),

  GOOGLE_CALENDAR_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_CALENDAR_CLIENT_SECRET: z.string().optional().default(""),

  // Google Ads — credencial da INSTALAÇÃO, não da organização (migration 0307).
  GOOGLE_ADS_DEVELOPER_TOKEN: z.string().optional().default(""),
  GOOGLE_ADS_OAUTH_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_ADS_OAUTH_CLIENT_SECRET: z.string().optional().default(""),

  NUVEMSHOP_APP_ID: z.string().optional().default(""),
  NUVEMSHOP_CLIENT_ID: z.string().optional().default(""),
  NUVEMSHOP_CLIENT_SECRET: z.string().optional().default(""),
  NUVEMSHOP_ENABLED: z
    .enum(["true", "false"])
    .optional()
    .default("false")
    .transform((v) => v === "true"),

  // App URLs
  NEXT_PUBLIC_APP_URL: z
    .string()
    .url()
    .default("http://localhost:3000"),
  NEXT_PUBLIC_ADMIN_URL: z
    .string()
    .url()
    .default("http://localhost:3000"),
  META_WEBHOOK_BASE_URL: z.string().optional().default(""),
  META_GRAPH_BASE_URL: z.string().optional().default(""),
  META_ADS_GRAPH_BASE_URL: z.string().optional().default(""),

  APP_NAME: z.string().optional().default(""),
  APP_LOGO_URL: z.string().optional().default(""),
  APP_ACCENT_HEX: z.string().optional().default(""),

  SIGNUP_MODE: z.string().optional().default(""),

  VAPID_PUBLIC_KEY: z.string().optional().default(""),
  VAPID_PRIVATE_KEY: z.string().optional().default(""),
});

let parsed = schema.safeParse(process.env);

if (!parsed.success && isBuildPhase) {
  const seeded: Record<string, string | undefined> = { ...process.env };
  for (const key of Object.keys(parsed.error.flatten().fieldErrors)) {
    if (!seeded[key]) seeded[key] = "https://build-placeholder.invalid";
  }
  parsed = schema.safeParse(seeded);
}

if (!parsed.success) {
  console.error("[env] Falha de validação de variáveis de ambiente:");
  console.error(parsed.error.flatten().fieldErrors);
  throw new Error(
    "Invalid environment variables. See the error above and adjust the installation's .env (or .env.local, in dev).",
  );
}

export const env = parsed.data;

if (env.NODE_ENV === "production") {
  const vercelCron = process.env.CRON_SECRET?.trim();
  if (vercelCron) {
    env.INTERNAL_CRON_SECRET = vercelCron;
  }
}

if (
  !env.AI_GATEWAY_API_KEY &&
  !env.ANTHROPIC_API_KEY &&
  !env.OPENROUTER_API_KEY &&
  !env.OPENAI_API_KEY
) {
  console.warn(
    "[env] No AI key is configured in the environment " +
      "(AI_GATEWAY_API_KEY, ANTHROPIC_API_KEY, OPENROUTER_API_KEY or OPENAI_API_KEY). " +
      "This doesn't prove the agent has no credentials: each organization can have a key " +
      "saved under AI › Credentials. We only know a key is truly missing when the full turn " +
      "resolution finds none of the available options.",
  );
}
if (!env.OPENAI_API_KEY) {
  console.warn(
    "[env] OPENAI_API_KEY ausente — ela é o ÚLTIMO degrau da escada de chave da OpenAI " +
      "(preparo de material do acervo e transcrição de áudio). Se alguma organização já " +
      "cadastrou a chave em IA › Credenciais, os dois seguem funcionando por ela; se não " +
      "cadastrou nenhuma, ambos ficam parados até que alguém cadastre — pela tela ou aqui.",
  );
}
if (!env.IMPERSONATE_COOKIE_SECRET || env.IMPERSONATE_COOKIE_SECRET.length < 32) {
  console.warn(
    "[env] IMPERSONATE_COOKIE_SECRET not set or shorter than 32 chars — impersonate flow will return 503 at runtime.",
  );
}

export type Env = typeof env;
