/** Validação de env vars com Zod. */

import { z } from "zod";

import { RETENCAO_TETO_DIAS } from "@/lib/retencao/politica";

const isProd = process.env.NODE_ENV === "production";

/**
 * Durante `next build` (NEXT_PHASE=phase-production-build) os segredos de runtime
 * ainda não existem — só as NEXT_PUBLIC_* são embutidas no bundle.
 */
const isBuildPhase = process.env.NEXT_PHASE === "phase-production-build";

/**
 * Em produção exigimos todas as vars críticas. Em dev, algumas são opcionais
 * pra permitir setup parcial (ex: dev sem WAHA quando trabalhando só na UI).
 */
const required = (name: string) =>
  isProd
    ? z.string().min(1, `${name} is required in production`)
    : z.string().default("");

const requiredAlways = (name: string) => z.string().min(1, `${name} is required`);

/** Knob de retenção em dias: NUNCA derruba o app. */
const diasDeRetencao = (nome: string, padrao: number) =>
  z.coerce
    .number()
    .int()
    .positive()
    .default(padrao)
    .catch(({ error }) => {
      console.warn(
        `[env] ${nome} inválida (${JSON.stringify(process.env[nome])}) — usando o padrão ${padrao} dias. ` +
          `Só número inteiro maior que zero vale aqui; "0" não desliga a poda. ` +
          `(${error.issues[0]?.message ?? "valor recusado"})`,
      );
      return padrao;
    })
    .transform((valor) => {
      // O teto é aplicado DEPOIS do catch: `catch` devolve o padrão só para
      // valor inválido, e um `9999999` é um número VÁLIDO demais — ele passaria …
      if (valor > RETENCAO_TETO_DIAS) {
        console.warn(
          `[env] ${nome}=${valor} está acima do teto de ${RETENCAO_TETO_DIAS} dias — usando ${RETENCAO_TETO_DIAS}.`,
        );
        return RETENCAO_TETO_DIAS;
      }
      return valor;
    });

const schema = z.object({
  // Node
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  // Supabase — obrigatórias sempre (até pra dev local)
  NEXT_PUBLIC_SUPABASE_URL: requiredAlways("NEXT_PUBLIC_SUPABASE_URL").url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: requiredAlways("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  SUPABASE_SERVICE_ROLE_KEY: requiredAlways("SUPABASE_SERVICE_ROLE_KEY"),
  /** Endereço do Supabase PARA O SERVIDOR, e só para ele (issue #1082). */
  SUPABASE_SERVER_URL: z.string().optional().default(""),

  // Cron / interno
  INTERNAL_SECRET: required("INTERNAL_SECRET"),
  /** Optional dedicated secret for cron endpoints (S-06.07 onwards). */
  INTERNAL_CRON_SECRET: z.string().optional().default(""),
  /**
   * Segredo do DONO DA INSTALAÇÃO para `POST /api/v1/tenants/provision` (um
   * sistema externo cria organizações).
   */
  TENANT_PROVISIONING_SECRET: z.string().optional().default(""),

  // Laboratório local de extensões: origem HTTP exata em 127.0.0.1. O cliente
  // recusa a exceção se a URL do app não for loopback. Vazio mantém HTTPS público.
  EXTENSIONS_LOCAL_CATALOG_ORIGIN: z.string().optional().default(""),

  /** Retenção do arquivo do corpo cru dos webhooks (`webhook_events_log`). */
  WEBHOOK_LOG_BODY_RETENTION_DAYS: diasDeRetencao("WEBHOOK_LOG_BODY_RETENTION_DAYS", 7),
  /** Quando a LINHA some, e não só o corpo. Horizonte longo de propósito: */
  WEBHOOK_LOG_ROW_RETENTION_DAYS: diasDeRetencao("WEBHOOK_LOG_ROW_RETENTION_DAYS", 90),
  /** Retenção do HISTÓRICO de leads captados (`webhook_lead_captures`). */
  LEAD_CAPTURE_RETENTION_DAYS: z.string().optional().default(""),

  // Encryption keys (pgcrypto)
  CPF_ENCRYPTION_KEY: required("CPF_ENCRYPTION_KEY"),
  // Opcional (template genérico) — só necessária ao ligar NUVEMSHOP_ENABLED.
  NUVEMSHOP_OAUTH_ENCRYPTION_KEY: z.string().optional().default(""),
  WAHA_BYO_ENCRYPTION_KEY: required("WAHA_BYO_ENCRYPTION_KEY"),
  /**
   * AES-256-GCM key (32 bytes em base64) usada pra cifrar API keys em
   * `ai_provider_credentials`. Em produção é obrigatória;
   */
  AI_CRED_AES_KEY: required("AI_CRED_AES_KEY"),

  // Postgres direto do Supabase (Settings → Database) — só as rotas de skills
  // instaláveis (import/install) usam `pg` cru (mesmo pool do agent-engine).
  SUPABASE_DB_URL: required("SUPABASE_DB_URL"),
  /** A conexão de DDL do KIT (install.sh/update.sh/backup.sh), não do app. */
  SUPABASE_DB_ADMIN_URL: z.string().optional().default(""),

  // WAHA
  WAHA_API_BASE_URL: required("WAHA_API_BASE_URL"),
  WAHA_API_KEY: required("WAHA_API_KEY"),
  WAHA_WEBHOOK_BASE_URL: required("WAHA_WEBHOOK_BASE_URL"),
  // Segredo com que o WAHA assina os webhooks. O compose já o entrega ao
  // contêiner do WAHA;
  WAHA_HMAC_SECRET: z.string().optional().default(""),
  // "true" exige assinatura válida em todo webhook do WAHA. Fica desligado por
  // padrão porque sem a variável certa o WAHA não assina (medido:
  WAHA_WEBHOOK_REQUIRE_SIGNATURE: z.string().optional().default("false"),

  // NUNCA `required()`: o serviço `wacalls` vive num profile do compose que
  // nasce DESLIGADO, então a instalação normal não o tem.
  WACALLS_API_BASE_URL: z.string().optional().default(""),
  // O upstream autenticado NÃO tem modo aberto: sem este Bearer, a API só é
  // alcançável pelo cookie de login do navegador, e um processo …
  WACALLS_API_TOKEN: z.string().optional().default(""),

  // Mesmo desenho de WACALLS_API_BASE_URL: NUNCA `required()`.
  PROSPECTING_LOCAL_HTTP_URL: z.string().optional().default(""),

  // Mesmo desenho de WACALLS_API_BASE_URL: NUNCA `required()`.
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

  // Só `true` liga (decisão do dono, doc 54). Vazio = a instalação não oferece o
  // canal: sem aba em Conexões, rota de conexão 404, webhook recusado.
  DATAFY_ENABLED: z.string().optional().default(""),

  // Chave da conta do provedor parceiro DA INSTALAÇÃO. Vazia = a tela de
  // Conexões oferece só a conexão por chave própria, como antes. É
  ZERNIO_PLATFORM_API_KEY: z.string().optional().default(""),

  // Upstash Redis
  UPSTASH_REDIS_REST_URL: required("UPSTASH_REDIS_REST_URL"),
  UPSTASH_REDIS_REST_TOKEN: required("UPSTASH_REDIS_REST_TOKEN"),

  // AI providers — env-gated. Worker no-ops with skip="ai_gateway_key_missing"
  // when AI_GATEWAY_API_KEY is absent, so production boot must not be fatal.
  AI_GATEWAY_API_KEY: z.string().optional().default(""),
  AI_GATEWAY_BASE_URL: z.string().optional().default(""),
  // OpenRouter: alternativa ao gateway da Vercel, compatível com a API da
  // OpenAI. Opcional — sem ela nada muda;
  OPENROUTER_API_KEY: z.string().optional().default(""),
  OPENROUTER_BASE_URL: z.string().optional().default(""),
  // Atribuição OPCIONAL da OpenRouter (`HTTP-Referer` / `X-Title`): identifica a
  // instalação no painel e no ranking público DELES.
  OPENROUTER_APP_URL: z.string().optional().default(""),
  OPENROUTER_APP_TITLE: z.string().optional().default(""),
  VERCEL_AI_GATEWAY_URL: z.string().optional().default(""),
  ANTHROPIC_API_KEY: z.string().optional().default(""),
  OPENAI_API_KEY: z.string().optional().default(""),
  // Esforço de raciocínio dos modelos da OpenAI (o*, gpt-5*, gpt-6*). `z.string()`
  // e NUNCA `z.enum` (motivo mais abaixo, em AGENT_DISPATCH_CONSUMER):
  OPENAI_REASONING_EFFORT: z.string().optional().default(""),
  // Cache de prompt nos Claude pela OpenRouter (ligado por padrão; `off` desliga).
  // `z.string()` pelo mesmo motivo do knob acima:
  OPENROUTER_PROMPT_CACHE: z.string().optional().default(""),
  // Transcrição de áudio num serviço COMPATÍVEL com o da OpenAI (Groq, um
  // Whisper próprio):
  TRANSCRIPTION_API_KEY: z.string().optional().default(""),
  TRANSCRIPTION_BASE_URL: z.string().optional().default(""),
  TRANSCRIPTION_MODEL: z.string().optional().default(""),
  // Idiomas esperados no áudio, ISO-639-1 separados por vírgula ("es" ou
  // "pt,es"). Vazio = o serviço detecta sozinho.
  TRANSCRIPTION_LANGUAGES: z.string().optional().default(""),
  // Foto só passa pela visão (paga) quando alguém da empresa vai ler a
  // descrição. `defer` (padrão) liga a trava:
  MEDIA_VISION_WITHOUT_READER: z.string().optional().default("defer"),
  // Endereço da API do Jev (TypeSafe AI). Vazio é ausente: vale
  // https://api.typesafe.ai.
  JEV_API_BASE_URL: z.string().optional().default(""),
  // Endereço de TESTE da API do provedor de cobrança. Existe só para o dublê
  // do e2e (tests/e2e/fixtures/provedor-de-cobranca.ts, porta 3995).
  COBRANCA_API_BASE_URL_TESTE: z.string().optional().default(""),
  // Destinos internos que o DONO DA INSTALAÇÃO autoriza (decisão 22-d, #1004):
  IA_DESTINOS_INTERNOS_PERMITIDOS: z.string().optional().default(""),

  // Fusão (Fase 4): DONO ÚNICO dos eventos ai_agent.dispatch_requested.
  AGENT_DISPATCH_CONSUMER: z.enum(["engine", "native"]).optional().default("engine"),

  // Há um worker drenando o `event_log` em laço ao lado deste app? Quem declara
  // é o compose que sobe os dois (`docker-compose.prod.yml`), não o `.env` …
  EVENT_LOG_WORKER_DRAINS: z.string().optional().default(""),

  /**
   * Kill switch do teto de gasto de IA — a alavanca que o operador da VPS puxa
   * às 2h da manhã quando a IA parou e ele não sabe SQL.
   */
  AI_BUDGET_ENFORCEMENT: z.string().optional().default("on"),

  // As duas chaves do MOTOR que também são comportamento da INSTALAÇÃO (issue
  // #1034):
  DISCLOSURE_MODE: z.string().optional(),
  PROMISE_SEMANTIC_ENABLED: z.string().optional(),

  // `EVENT_LOG_WORKER_ENABLED` viveu aqui até 2026-08-25 e NUNCA teve leitor:

  // O endpoint :test devolve um trace fake quando esta flag = 'true'.
  // Default 'false' desde que a S-13.08 landou:
  INTERNAL_AGENT_RUN_STUB: z
    .enum(["true", "false"])
    .optional()
    .default("false")
    .transform((v) => v === "true"),

  // Sentry
  SENTRY_DSN: z.string().optional().default(""),

  /** Resend — o transporte de TODO e-mail transacional (convite, LGPD, alarme). */
  RESEND_API_KEY: z.string().optional().default(""),
  RESEND_FROM_EMAIL: z.string().optional().default(""),

  /**
   * SMTP — o SEGUNDO transporte de e-mail, ao lado da Resend, nunca no lugar
   * dela. Quem já roda com Resend não mexe em nada;
   */
  CADENCIA_LIMITE_EMAILS_POR_DIA: z.coerce.number().int().min(1).max(10_000).optional().default(60),
  SMTP_HOST: z.string().optional().default(""),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional().default(587),
  SMTP_SECURITY: z.enum(["starttls", "tls", "none"]).optional().default("starttls"),
  SMTP_USERNAME: z.string().optional().default(""),
  SMTP_PASSWORD: z.string().optional().default(""),
  SMTP_FROM_EMAIL: z.string().optional().default(""),
  SMTP_FROM_NAME: z.string().optional().default(""),

  /**
   * E-mail de suporte que a instalação mostra ao CLIENTE FINAL (tela de conta
   * suspensa, tela de cobrança).
   */
  SUPPORT_EMAIL: z.string().optional().default(""),

  // EPIC-11 Impersonate cookie HMAC secret. Optional at boot (route returns
  // 503 at runtime if missing/short);
  IMPERSONATE_COOKIE_SECRET: z.string().optional().default(""),

  /** Retenção do histórico que o cron `data-retention` poda (issue #261). */
  JOB_QUEUE_RETENTION_DAYS: z.string().optional().default(""),
  AUDIT_LOG_RETENTION_DAYS: z.string().optional().default(""),
  /**
   * Conversa da equipe com a IA sobre um caso (migration 0281). `z.string()`
   * pela MESMA razão das duas acima:
   */
  CASE_CHAT_RETENTION_DAYS: z.string().optional().default(""),
  /**
   * Passagem do atendimento para uma pessoa (migration 0291). `z.string()` pela
   * MESMA razão das três acima — quem interpreta é `lib/retencao/politica.ts` …
   */
  PASSAGEM_RETENTION_DAYS: z.string().optional().default(""),
  /**
   * Registro de entrega do aviso de caso no WhatsApp da equipe (migration
   * 0292).
   */
  CASE_ALERT_RETENTION_DAYS: z.string().optional().default(""),
  /** Candidato da prospecção nativa vencido (migration 0408, issue #1313). */
  PROSPECCAO_RETENTION_DAYS: z.string().optional().default(""),
  /**
   * Observações do Jev (migration 0421): o par Jev × mecanismo de hoje que o
   * cartão compara, sem texto de cliente.
   */
  JEV_OBSERVACOES_RETENTION_DAYS: z.string().optional().default(""),
  /**
   * Rascunho sugerido por integração JÁ VENCIDO (`conversation_drafts`,
   * migration 0419, issue #1686).
   */
  DRAFT_RETENTION_DAYS: z.string().optional().default(""),
  /**
   * Candidatos ao golden set (migration 0428, issue #1695): rótulo de near-miss
   * e de divergência, sem texto de cliente.
   */
  GOLDEN_CANDIDATES_RETENTION_DAYS: z.string().optional().default(""),
  /**
   * As tabelas append-only da IA (migration 0587). `z.string()` pela MESMA razão
   * das irmãs — quem interpreta é `lib/retencao/politica.ts`, onde lixo cai no …
   */
  AI_TELEMETRY_RETENTION_DAYS: z.string().optional().default(""),
  PACING_LEDGER_RETENTION_DAYS: z.string().optional().default(""),
  OUTBOUND_COPIES_RETENTION_DAYS: z.string().optional().default(""),
  LEAD_CHECKPOINT_RETENTION_DAYS: z.string().optional().default(""),

  // LGPD export (S-08.04)
  LGPD_SIGNING_KEY: z.string().optional().default(""),
  LGPD_EXPORT_EXPIRES_HOURS: z.string().optional().default("72"),
  LGPD_DPO_EMAIL: z.string().optional().default(""),

  // Google Agenda — opcional, e é a DECISÃO 3.1 em forma de schema. Sem as
  // duas, o módulo de agenda funciona INTEIRO:
  GOOGLE_CALENDAR_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_CALENDAR_CLIENT_SECRET: z.string().optional().default(""),

  // Google Ads — credencial da INSTALAÇÃO, não da organização (migration 0307).
  GOOGLE_ADS_DEVELOPER_TOKEN: z.string().optional().default(""),
  GOOGLE_ADS_OAUTH_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_ADS_OAUTH_CLIENT_SECRET: z.string().optional().default(""),

  // Nuvemshop — opcional (template genérico open-source). Só exigidas quando
  // NUVEMSHOP_ENABLED=true; o runtime já degrada via getConfig()==null.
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
  /** URL pública opcional para os webhooks da Meta (WhatsApp Cloud API / canais oficiais). */
  META_WEBHOOK_BASE_URL: z.string().optional().default(""),
  /** Base (host) da Graph API do canal oficial, e a do eixo de anúncio (#817). */
  META_GRAPH_BASE_URL: z.string().optional().default(""),
  META_ADS_GRAPH_BASE_URL: z.string().optional().default(""),

  // Marca da instalação (white-label) — ver lib/branding.ts. Sem
  // prefixo NEXT_PUBLIC_ de propósito:
  APP_NAME: z.string().optional().default(""),
  APP_LOGO_URL: z.string().optional().default(""),
  /**
   * Cor da marca — um hex (`#506d48`), do qual `lib/branding/` deriva a rampa
   * inteira. Vazio = o produto se pinta com a cor dele.
   */
  APP_ACCENT_HEX: z.string().optional().default(""),

  /**
   * Com o que a instalação NASCE quanto a cadastro: `aberto` (padrão),
   * `com_aprovacao` ou `so_convite`.
   */
  SIGNUP_MODE: z.string().optional().default(""),

  /**
   * Par VAPID do Web Push. Opcionais: sem elas a bandeja só funciona com a aba
   * viva (Notification API + SW local).
   */
  VAPID_PUBLIC_KEY: z.string().optional().default(""),
  VAPID_PRIVATE_KEY: z.string().optional().default(""),
});

let parsed = schema.safeParse(process.env);

// Na fase de build da imagem Docker, semeia placeholders pras vars que faltam
// (URL válida, passa .url()/.min(1)) e revalida — permite `next build` sem os …
if (!parsed.success && isBuildPhase) {
  const seeded: Record<string, string | undefined> = { ...process.env };
  for (const key of Object.keys(parsed.error.flatten().fieldErrors)) {
    if (!seeded[key]) seeded[key] = "https://build-placeholder.invalid";
  }
  parsed = schema.safeParse(seeded);
}

if (!parsed.success) {
  // Log estruturado pra debug. Sentry capturaria via uncaught.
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
    // Agendador externo que injeta `CRON_SECRET` (é o nome de mercado) chama as
    // rotas com `Bearer $CRON_SECRET`, e `lib/auth/cron-auth.ts` só confere o …
    env.INTERNAL_CRON_SECRET = vercelCron;
  }
}

// Este processo só conhece as chaves do AMBIENTE. As credenciais cadastradas em
// IA › Credenciais moram no banco e são resolvidas mais tarde, no contexto da …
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
// Este aviso ANUNCIAVA UM DESFECHO que o boot não tem como saber, e a correção
// aqui é a mesma que o bloco de cima já pagou uma vez.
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
