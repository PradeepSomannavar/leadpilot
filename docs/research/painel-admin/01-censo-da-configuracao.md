# Configuration surface census — what the admin panel impacts

> **Investigation A** of the epic "facility admin panel".
> Worktree `/Users/rafaelmelgaco/wt/painel-admin`, branch `feat/painel-de-administracao`.
> **Measured SHA: `b264bd2d65539cb415f09f1e64742cdea6eb719a`**, `git status --porcelain` empty at the
> start of measurement. Measured on 2026-09-17.
>
> Every numerical statement here brings the command that produced it. Where could affirmation
> turn command, she turned: number gets old, `rode isto` doesn't.

---

## 0. The size of the surface (and why 57 doesn't add up)

The briefing for this investigation said "I measured 57." **I measured 64.** The command:

```bash
python3 - <<'PY'
import re
src = open("lib/env.ts", encoding="utf-8").read()
b = src[src.index("const schema = z.object({"):src.index("\n});", src.index("const schema"))]
b = re.sub(r"/\*.*?\*/", "", b, flags=re.S)          # tira comentário de bloco
b = re.sub(r"^\s*//.*$", "", b, flags=re.M)          # tira comentário de linha
print(len(re.findall(r"^  ([A-Z][A-Z0-9_]*):", b, flags=re.M)))
PY
# → 64
```

Control against the changed ruler (the same count in another way, counting only the
lines that open a validator):

```bash
awk '/^const schema = z.object\(\{$/,/^\}\);$/' lib/env.ts \
  | grep -cE '^  [A-Z][A-Z0-9_]*: *(z\.|required|diasDeRetencao)'
# → 60
```

**The two probes disagree, and the difference is explainable, not a defect.** The 4
The difference is those that open with a validator on their own line (`z` on the bottom line):
`NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_ADMIN_URL`, `INTERNAL_AGENT_RUN_STUB`,
`NUVEMSHOP_ENABLED`. The ruler of the first command (key name at the beginning of the line) is
which corresponds to the "key declared in the schema"; that of the second account "key whose
statement fits on one line." **The authority is first: 64.**

I didn't find how to reproduce 57 from this SHA; I declare as unreconciled.

### ⚠ `lib/env.ts`'s schema is NOT the entire configuration surface

There is **a second Zod schema**, that of the worker, at `lib/agent-engine/env.ts`, with **84
keys**, of which only **12** are also in the first:

```bash
python3 - <<'PY'
import re
src=open("lib/agent-engine/env.ts",encoding="utf-8").read()
b=src[src.index("const envSchema = z.object({"):src.index("\n});")]
b=re.sub(r"/\*.*?\*/","",b,flags=re.S); b=re.sub(r"^\s*//.*$","",b,flags=re.M)
print(len(re.findall(r"^  ([A-Z][A-Z0-9_]*):",b,flags=re.M)))
PY
# → 84
```

And there are **20 names read by `process.env.X` in production code that are not in
neither** — among them `INVITE_TOKEN_SECRET`, `AUTH_RATE_LIMIT_LOGIN_IP`,
`META_PHONE_NUMBER_ID`, `META_SYSTEM_USER_TOKEN`, `ZERNIO_API_KEY`,
`META_GRAPH_VERSION`, `APP_VERSION`. The command that produces them is in section 6.

Two more (`META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`) even escape this command,
because they are read by **alias**: `lib/channels/meta/app.ts` receives
`source: Record<string,string|undefined> = process.env` and reads `source.META_APP_SECRET`.
A probe looking for `process.env.` will not see them.

**Consequence for whoever designs the panel:** "the panel covers `lib/env.ts`" is not the
even if "panel covers `.env`". There are three different censuses, and the `.env` that
`install.sh` writes is the largest of the three.

---

## 1. The three processes — and where silent failure mode lives

Measured in `docker-compose.prod.yml`:

```bash
grep -n "env_file" docker-compose.prod.yml
# → 38 (app), 98 (worker). E MAIS NENHUM.
python3 -c "
import re; y=open('docker-compose.prod.yml',encoding='utf-8').read()
b=y[y.index('\n  scheduler:'):y.index('\n  # ── Chamada de voz')]
print('env_file?', 'env_file' in b, '| environment:', re.findall(r'^      ([A-Z_]+):',b,flags=re.M))"
# → env_file? False | environment: ['TZ', 'INTERNAL_SECRET']
```

| service | how it is born | what runs | where the variables come from |
|---|---|---|---|
| `app` | `image: ghcr.io/…/deskcommcrm:stable` | `node server.js` (Next standalone) | Entire `.env` (`env_file`) |
| `worker` | `image: ghcr.io/…/deskcomm-worker:stable` | `pnpm exec tsx workers/agent-worker/main.ts` (`Dockerfile.worker:27`) | Entire `.env` + `WAHA_API_BASE_URL` override |
| `scheduler` | `image: ghcr.io/…/deskcomm-scheduler:stable` | `docker/scheduler/entrypoint.sh` → `crond` | **only `TZ` and `INTERNAL_SECRET`** |

**`scheduler` is not a third-party configuration reader.** It writes a crontab and
beats `curl` in `http://app:3000/api/v1/cron/*` with `Bearer $INTERNAL_SECRET`. All cron
executes **within process `app`**. Of the 64 keys, it reads **one**.

### `worker` loads BOTH schemas

I traced the module graph from the worker entrypoint (450 modules):

```bash
# script completo em /tmp/painel-censo (resolve @/ e ./, segue import/export/require)
# resultado: 450 módulos, e lib/env.ts ESTÁ entre eles.
grep -rlE "from ['\"]@/lib/env['\"]" $(cat /tmp/painel-censo/worker-graph.txt | tr '\n' ' ') | wc -l
# → 19 módulos do grafo do worker importam @/lib/env
```

Os importadores incluem `lib/supabase/admin.ts`, `lib/audit/index.ts`,
`lib/branding/instalacao.ts`, `lib/crypto/aes_gcm.ts`, `lib/email/resend.ts`.
In other words: **the worker also validates the 64 keys at boot** — one `required()` missing
Takes down both containers, not just the app.

### The failure mode that can kill the panel, in one sentence

`lib/env.ts:392` does `schema.safeParse(process.env)` **once**, and `lib/env.ts:415`
exports `const env = parsed.data`. `lib/agent-engine/env.ts:221` (`loadEnv`) is called
**once**, at `workers/agent-worker/main.ts:622`.

> **Every value of `env.*` is a photo of `process.env` at the time of THAT boot
> container.** A screen on `app` that writes to the bank only changes the behavior of `worker`
> if the worker code **reads the bank**. If it reads `env.X`, the screen will say "saved" and the
> agent will continue with the `.env` value until someone restarts the container — without
> symptom on no screen.

The purest limiting case is `AGENT_DISPATCH_CONSUMER`: single reader in
`workers/agent-worker/main.ts:314`, solved by `loadEnv()`. No `app` screen
reaches that value, today or later.

**Measured good news:** almost nothing is read in module scope, so replace `env.X` with
an async resolver is in-place replacement, not refactoring.

```bash
# leituras de chave do schema em escopo de MÓDULO (congeladas no boot do módulo)
# → 4 ocorrências, todas conhecidas:
#   lib/env.ts (NODE_ENV, interno)
#   sentry.server.config.ts / sentry.edge.config.ts / workers/agent-worker/main.ts (SENTRY_DSN)
```

`SENTRY_DSN` is therefore the only schema key that a panel **cannot** get
Hot switch without restart: Sentry SDK is initialized at the top of the file.

---

## 2. The census table

Colunas: **processes that read** comes from the crossing of two graphs of real modules
(worker entrypoint × all `app/**` entries + `middleware`/`instrumentation`),
not from folder convention. **Number of readers** counts production files
(excludes `tests/`, `scripts/`, `evidence/`, `*.test.*`, `*.spec.*`) in which it appears
`env.X`, `process.env.X` ou `process.env["X"]`.

| variable | category | processes that read | number of readers (prod) | evidence | justification |
|---|---|---|---|---|---|
| `INTERNAL_SECRET` | BOOTSTRAP | app + scheduler | 31 | `app/api/internal/agents/run/route.ts:49` | ⚠ outside the mold: the pair lives in the container `scheduler`, which does NOT have `env_file` or access to the bank — just `environment: TZ, INTERNAL_SECRET`. Changing the bank does not change the crontab. |
| `INTERNAL_CRON_SECRET` | BOOTSTRAP | app | 25 | `app/api/v1/cron/agenda-expira-pendentes/route.ts:67` | Same pair as above; and in production environment `CRON_SECRET` overwrites it (lib/env.ts:427). |
| `NEXT_PUBLIC_SUPABASE_URL` | BOOTSTRAP | app + worker | 10 | `app/api/v1/health/route.ts:71` | It is the address of the bank itself: without it `createAdminClient()` does not exist, so there is no line to read. |
| `NODE_ENV` | BOOTSTRAP | app + worker | 7 | `app/onboarding/layout.tsx:35` | Process mode, recorded in the image (`Dockerfile` runner `ENV NODE_ENV=production`); no screen decides this. |
| `WAHA_API_KEY` | BOOTSTRAP | app + worker | 7 | `app/api/v1/channel-sessions/[id]/qr/route.ts:85` | ⚠ the pair is `WAHA_API_KEY_SHA512`, delivered to the container WAHA by compose — a variable that isn't even in the schema. Switching to canvas would require recreating the container. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | BOOTSTRAP | app + worker | 5 | `app/api/v1/health/route.ts:75` | Browser client credential; Without it, no one can log in to get to the panel. |
| `SUPABASE_SERVICE_ROLE_KEY` | BOOTSTRAP | app + worker | 5 | `lib/agent-engine/agent/request-deps.ts:26` | Admin client key, the ONLY role with grant in tables `platform_*` (0201:60). |
| `SUPABASE_DB_URL` | BOOTSTRAP | app + worker | 4 | `lib/agent-engine/db/request-pool.ts:15` | Raw `pg` Connection string — this is how the worker reaches the bank. |
| `UPSTASH_REDIS_REST_TOKEN` | BOOTSTRAP | app + worker | 3 | `app/api/v1/health/route.ts:107` | ⚠ the pair is `SRH_TOKEN` in the container `srh` (docker-compose.prod.yml). |
| `WACALLS_API_TOKEN` | BOOTSTRAP | app + worker | 3 | `app/api/v1/voice/events/route.ts:75` | ⚠ peer is `WACALLS_API_TOKEN` in container `wacalls` (profile `voz`). |
| `WAHA_HMAC_SECRET` | BOOTSTRAP | app | 1 | `lib/waha/webhook-auth.ts:53` | ⚠ the pair is `WHATSAPP_HOOK_HMAC_KEY` in the container WAHA (docker-compose.prod.yml) — with `_KEY`, the name without it the WAHA ignores and never signs. |
| `SUPABASE_DB_ADMIN_URL` | BOOTSTRAP | **none** | 0 | `— (sem leitor)` | Kit DDL connection; `tests/unit/env-ddl-fora-do-app.test.ts` PROHIBITS the app from reading it. |
| `WAHA_WEBHOOK_BASE_URL` | BOOTSTRAP | **none** | 0 | `— (sem leitor)` | ORPHAN in the code; the only consumer is compose, which mounts `WHATSAPP_HOOK_URL` from the container WAHA. |
| `IMPERSONATE_COOKIE_SECRET` | SKEY KEY | app | 2 | `lib/impersonate/cookie.ts:84` | impersonate cookie HMAC; a session secret does not go back to the bank that the session protects. |
| `VAPID_PRIVATE_KEY` | SKEY KEY | app + worker | 2 | `lib/notifications/vapid.ts:4` | Private half of the same pair. |
| `AI_CRED_AES_KEY` | SKEY KEY | app + worker | 1 | `lib/crypto/aes_gcm.ts:4` | Encrypts the API keys of `ai_provider_credentials` (AES-256-GCM in Node); keeping it encrypted by itself is circular. |
| `LGPD_SIGNING_KEY` | SKEY KEY | app + worker | 1 | `lib/lgpd/pades-signer.ts:24` | Signs the export PDF PAdES; it's signing key, not configuration. |
| `VAPID_PUBLIC_KEY` | SKEY KEY | app + worker | 1 | `lib/notifications/vapid.ts:4` | Half of an asymmetrical pair; changing invalidates all push subscriptions already made. |
| `CPF_ENCRYPTION_KEY` | SKEY KEY | **none** | 0 | `— (sem leitor)` | Declared cipher key `required()` — and ORPHAN: zero readers in production code. |
| `NUVEMSHOP_OAUTH_ENCRYPTION_KEY` | SKEY KEY | **none** | 0 | `— (sem leitor)` | The master key of `fn_encrypt_oauth`. IT ALREADY LIVES IN THE BANK (`private.app_secrets`), sown by the kit — no TS reads it. |
| `WAHA_BYO_ENCRYPTION_KEY` | SKEY KEY | **none** | 0 | `— (sem leitor)` | Declared cipher key `required()` — and ORPHAN: zero readers in production code. |
| `NEXT_PUBLIC_ADMIN_URL` | BUILD-TIME | **none** | 0 | `— (sem leitor)` | `ARG`+`ENV` in the Dockerfile build stage (lines 28 and 37) and ZERO code readers: it stays in the bundle and doesn't move anything. |
| `SENTRY_DSN` | KNOB | app + worker | 4 | `app/public-env-script.tsx:64` | ⚠ read in MODULE SCOPE at `sentry.server.config.ts`, `sentry.edge.config.ts` and `workers/agent-worker/main.ts` — frozen on SDK boot. |
| `NUVEMSHOP_ENABLED` | KNOB | app | 3 | `app/onboarding/done/page.tsx:22` | Module on/off; real reader, only at `app`. |
| `AI_BUDGET_ENFORCEMENT` | KNOB | app + worker | 2 | `lib/agent-engine/edge/llm/credentials.ts:102` | Spending kill switch; read in BOTH processes, and in the worker it comes from the boot `loadEnv()`. |
| `INTERNAL_AGENT_RUN_STUB` | KNOB | app | 2 | `app/api/v1/ai/agents/[id]/versions/[vid]/test/route.ts:169` | False trace on/off; real reader, only at `app`. |
| `AGENT_DISPATCH_CONSUMER` | KNOB | worker | 1 | `workers/agent-worker/main.ts:314` | ⚠ THE LIMIT CASE OF THE EPIC: SINGLE reader in `workers/agent-worker/main.ts:314`, read in `loadEnv()` of boot (main.ts:622). `app` screen DOES NOT reach. |
| `AUDIT_LOG_RETENTION_DAYS` | KNOB | app | 1 | `app/api/v1/cron/data-retention/route.ts:250` | Retention days; real reader in cron `data-retention`. |
| `EXTENSIONS_LOCAL_CATALOG_ORIGIN` | KNOB | app | 1 | `lib/extensions/service.ts:648` | Local laboratory exception (loopback origin); unique real reader. |
| `JOB_QUEUE_RETENTION_DAYS` | KNOB | app | 1 | `app/api/v1/cron/data-retention/route.ts:249` | Retention days; real reader in cron `data-retention`. |
| `LEAD_CAPTURE_RETENTION_DAYS` | KNOB | app | 1 | `app/api/v1/cron/webhook-log-retention/route.ts:70` | Retention days; real reader in cron (played by lib/retencao/politica.ts). |
| `LGPD_EXPORT_EXPIRES_HOURS` | KNOB | app + worker | 1 | `workers/lgpd-export-worker.ts:63` | Export link validity times; real reader in the export worker. |
| `SIGNUP_MODE` | KNOB | app | 1 | `lib/auth/politica-de-cadastro.ts:98` | ALREADY MIGRATED: `platform_settings` is above it (lib/auth/politica-de-cadastro.ts) and the screen is `/admin/cadastro`. |
| `TRANSCRIPTION_MODEL` | KNOB | app + worker | 1 | `workers/media-derive-worker.ts:491` | Transcription template name; real reader in the media derivation worker. |
| `WAHA_WEBHOOK_REQUIRE_SIGNATURE` | KNOB | app | 1 | `lib/waha/webhook-auth.ts:61` | Signature Requirement Boolean; real reader, only in process `app`. |
| `WEBHOOK_LOG_BODY_RETENTION_DAYS` | KNOB | app | 1 | `app/api/v1/cron/webhook-log-retention/route.ts:55` | Retention days; real reader in cron. |
| `WEBHOOK_LOG_ROW_RETENTION_DAYS` | KNOB | app | 1 | `app/api/v1/cron/webhook-log-retention/route.ts:56` | Retention days; real reader in cron. |
| `NEXT_PUBLIC_APP_URL` | MIGRAABLE | app + worker | 18 | `app/actions/auth/requestPasswordReset.ts:37` | ⚠ Migratable via the `env.*` path (runtime), BUT direct access `process.env.NEXT_PUBLIC_APP_URL` IS doubled in the build — see `app/app/webhooks/_components/SourceDetail.tsx:50-57`. |
| `WAHA_API_BASE_URL` | MIGRAABLE | app + worker | 7 | `app/api/v1/channel-sessions/[id]/qr/route.ts:84` | Internal address of WAHA; read in both processes, and compose OVERWRITEs in the worker (`environment: WAHA_API_BASE_URL: http://waha:3000`). |
| `WACALLS_API_BASE_URL` | MIGRAABLE | app + worker | 6 | `app/api/v1/voice/events/route.ts:72` | Internal address of WaCalls; empty string is the 'installation does not offer voice' signal. |
| `APP_NAME` | MIGRAABLE | app + worker | 5 | `app/admin/(protected)/marca/_form.tsx:231` | ALREADY MIGRATED (migration 0155 + `/admin/marca`). |
| `OPENAI_API_KEY` | MIGRAABLE | app + worker | 5 | `app/app/ai/routers/[id]/page.tsx:57` | AI credential; is the LAST rung of the ladder (lib/ai/embeddings/chave.ts). |
| `ANTHROPIC_API_KEY` | MIGRAABLE | app + worker | 4 | `app/app/ai/routers/[id]/page.tsx:56` | AI credential; direct precedent of `ai_provider_credentials`. |
| `APP_LOGO_URL` | MIGRAABLE | app + worker | 4 | `app/app/settings/marca/page.tsx:103` | ALREADY MIGRATED (0155). |
| `LGPD_DPO_EMAIL` | MIGRAABLE | app + worker | 4 | `lib/legal/operador.ts:71` | DPO contact; `lib/legal/operador.ts` already solves the DPO in layers. |
| `OPENROUTER_API_KEY` | MIGRAABLE | app + worker | 4 | `lib/agent-engine/edge/llm/credentials.ts:96` | AI credential; same resolution ladder as the others. |
| `UPSTASH_REDIS_REST_URL` | MIGRAABLE | app + worker | 3 | `app/api/v1/health/route.ts:106` | Internal address of `srh`; migrable, but the screen value is almost zero (it is constant in compose). |
| `AI_GATEWAY_API_KEY` | MIGRAABLE | app + worker | 2 | `lib/ai/embeddings/chave.ts:149` | AI credential — the repo ALREADY stores encrypted AI credentials per organization in `ai_provider_credentials`. |
| `AI_GATEWAY_BASE_URL` | MIGRAABLE | app + worker | 2 | `lib/ai/embeddings/chave.ts:152` | AI provider URL; read by function, never in module scope. |
| `SUPPORT_EMAIL` | MIGRAABLE | app + worker | 2 | `lib/branding/saida.ts:238` | Email shown to the end customer; it’s already branded content — same object as `platform_branding`. |
| `APP_ACCENT_HEX` | MIGRAABLE | app | 1 | `app/app/settings/marca/page.tsx:104` | ALREADY MIGRATED (0155); `.env` isn't even a seed here (install.sh never records it). |
| `GOOGLE_CALENDAR_CLIENT_ID` | MIGRAABLE | app | 1 | `lib/agenda/google/config.ts:79` | ALREADY MIGRATED (migration 0201 + `/admin/google`): bench first, `.env` as floor. |
| `GOOGLE_CALENDAR_CLIENT_SECRET` | MIGRAABLE | app | 1 | `lib/agenda/google/config.ts:80` | ALREADY MIGRATED (0201), encrypted by `fn_encrypt_oauth`. |
| `NUVEMSHOP_APP_ID` | MIGRAABLE | app + worker | 1 | `lib/nuvemshop/config.ts:22` | OAuth app installation credential — identical template to Google. |
| `NUVEMSHOP_CLIENT_ID` | MIGRAABLE | app + worker | 1 | `lib/nuvemshop/config.ts:23` | Idem. |
| `NUVEMSHOP_CLIENT_SECRET` | MIGRAABLE | app + worker | 1 | `lib/nuvemshop/config.ts:24` | Idem; this is exactly the case that 0201 solved for Google. |
| `OPENROUTER_APP_TITLE` | MIGRAABLE | app + worker | 1 | `lib/agent-engine/edge/llm/providers.ts:65` | Optional assignment (`X-Title`); read by function. |
| `OPENROUTER_APP_URL` | MIGRAABLE | app + worker | 1 | `lib/agent-engine/edge/llm/providers.ts:64` | Optional assignment (`HTTP-Referer`); read by function. |
| `OPENROUTER_BASE_URL` | MIGRAABLE | app + worker | 1 | `lib/ai/gateway.ts:77` | AI provider URL. |
| `RESEND_API_KEY` | MIGRAABLE | app + worker | 1 | `lib/email/resend.ts:56` | Email credential; read within `fromAddress()`/client, never in module scope. |
| `RESEND_FROM_EMAIL` | MIGRAABLE | app + worker | 1 | `lib/email/resend.ts:70` | Sender; read by function. |
| `TRANSCRIPTION_API_KEY` | MIGRAABLE | app + worker | 1 | `workers/media-derive-worker.ts:485` | Transcription credential; read by function in the media worker. |
| `TRANSCRIPTION_BASE_URL` | MIGRAABLE | app + worker | 1 | `workers/media-derive-worker.ts:462` | Transcription service URL. |
| `VERCEL_AI_GATEWAY_URL` | MIGRAABLE | **none** | 0 | `— (sem leitor)` | TOTAL ORPHAN: zero occurrences outside of `.env.example` and `docs/SETUP.md`. |

### Score

| category | no. | what does it mean for the panel |
|---|---|---|
| **MIGRAABLE** | 27 | can become a screen field; 5 of them **have already been converted** |
| **KNOB** | 15 | number/boolean of behavior; 1 is unreachable by `app` |
| **BOOTSTRAP** | 13 | can't live in the bank |
| **SKEY KEY** | 8 | cannot be stored encrypted by itself |
| **BUILD-TIME** | 1 | changing at runtime has no effect |
| **total** | **64** | |

Reproduce the scoreboard with the versioned classifier next to this document?
**There is not one — the classification is mine, in prose, and is the only item in this report
which does not come out of a command.** It is stated in section 6.

### Already migrated (the panel doesn't need to invent them, it needs to incorporate them)

`APP_NAME`, `APP_LOGO_URL`, `APP_ACCENT_HEX` (migration 0155 · `/admin/marca`),
`GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET` (0201 · `/admin/google`),
`SIGNUP_MODE` (`platform_settings` · `/admin/cadastro`). Outside the `lib/env.ts` schema,
`META_APP_SECRET` e `META_WEBHOOK_VERIFY_TOKEN` (0257 · `/admin/meta`).

### Orphans — field that the panel would offer without effect

**7 schema keys have ZERO readers in production code.** The command:

```bash
# para cada chave K do schema, procurar env.K / process.env.K fora de lib/env.ts,
# tests/, scripts/, evidence/ e arquivos .test./.spec.
# → CPF_ENCRYPTION_KEY, NUVEMSHOP_OAUTH_ENCRYPTION_KEY, WAHA_BYO_ENCRYPTION_KEY,
#   SUPABASE_DB_ADMIN_URL, WAHA_WEBHOOK_BASE_URL, VERCEL_AI_GATEWAY_URL,
#   NEXT_PUBLIC_ADMIN_URL
```

Three of them **have consumers outside TypeScript**, and therefore are not true orphans —
are from another jurisdiction:

| key | who consumes | where |
|---|---|---|
| `NUVEMSHOP_OAUTH_ENCRYPTION_KEY` | o **Postgres** | `hostgator-setup-kit/_common.sh:1034` sows into `private.app_secrets`; `private.fn_oauth_key()` reads it |
| `SUPABASE_DB_ADMIN_URL` | the **kit** (DDL) | `hostgator-setup-kit/_common.sh:434`; the app is FORBIDDEN to read it by `tests/unit/env-ddl-fora-do-app.test.ts` |
| `WAHA_WEBHOOK_BASE_URL` | o **compose** | `docker-compose.prod.yml:138` mounts `WHATSAPP_HOOK_URL` from container WAHA |

**Four are real orphans — no one, anywhere, reads them:**

```bash
rg -n "VERCEL_AI_GATEWAY_URL" -g '!node_modules' .   # → só .env.example:129 e docs/SETUP.md:274
rg -n "CPF_ENCRYPTION_KEY"    -g '!node_modules' . | grep -vE "^\./(tests|docs|scripts)/"
# → .env.example, .env.hostgator.example, install.sh (gera e grava). Nenhum leitor.
```

And two of them are worse than inert: **`CPF_ENCRYPTION_KEY` and `WAHA_BYO_ENCRYPTION_KEY`
are `required()`** (`lib/env.ts:117` and `lib/env.ts:120`), that is, **every installation of
production refuses to go up without two cipher keys that no line of code uses** —
and the two containers (app and worker) validate the same 64. `NEXT_PUBLIC_ADMIN_URL` is the
fourth, and is also the only pure copy of BUILD-TIME: `ARG` + `ENV` in the development stage.
build (`Dockerfile:28` and `:37`), baked into the bundle, read by no one.

---

## 3. BUILD-TIME in this repo — proof, why general knowledge LIES here

The general rule ("`NEXT_PUBLIC_*` is build-time") **does not describe this repo**, and handling it
as true I would classify 5 keys wrong. What was measured:

**(a) Dockerfile stage `runner` does NOT define any `NEXT_PUBLIC_*`.**

```bash
awk '/FROM node:22-alpine AS runner/,0' Dockerfile | grep -cE "NEXT_PUBLIC"
# → 0
```

The `ARG`/`ENV NEXT_PUBLIC_*` only exist at stage `build` (`Dockerfile:28-37`), and with
valores **placeholder** (`https://placeholder.supabase.co`, `https://placeholder.invalid`).

**(b) What saves the app is the `safeParse` over the entire object.**
`lib/env.ts:392` does `schema.safeParse(process.env)` — access to the OBJECT, which the
compiler static overriding does not achieve. That's why `env.NEXT_PUBLIC_APP_URL` is the
**runtime** value, coming from `env_file`. `app/public-env-script.tsx:22-25`'s comment
It says this with the measurement next to it.

**(c) DIRECT access continues to be bent — and there is the scar in the repo.**
`app/public-env-script.tsx:14-20` records the measurement: `lib/branding/logo.ts` accessed
`process.env.NEXT_PUBLIC_SUPABASE_URL` statically and the compiler doubled the function
entirely into `function n(){return"https://placeholder.supabase.co".trim()}` — a broken logo
in every Docker installation. Today `lib/branding/logo.ts:137-169` reads
`window.__PUBLIC_ENV__` in the browser and `process.env` **integer** on the server, with the
written reason. The gate is `tests/unit/marca-nao-pode-assar-o-dominio.test.ts`.

**(d) The only direct access left in production is aware of this.**

```bash
rg -n "process\.env\.NEXT_PUBLIC_APP_URL" --glob '!tests/**' --glob '!scripts/**' .
# → app/app/webhooks/_components/SourceDetail.tsx:57  (client component; cai em
#   window.location.origin quando há window — o comentário nas linhas 50-53 explica)
```

> **Rule that the panel must inherit:** `NEXT_PUBLIC_*` is only build-time when read by
> literal `process.env.NOME`. Read through `env.*` (the whole object) or through
> `window.__PUBLIC_ENV__`, it's runtime. A panel field over one of these keys
> works — as long as no consumer accesses it by its literal name.

---

## 4. The "screen that configures" standard that has already passed CI

There are **four** instances of the same mold, and the third and fourth declare themselves to be clones of the same mold.
first in the header itself. Copying this template is the cheap decision.

| screen | table | migration | writer | reader/resolver |
|---|---|---|---|---|
| `app/admin/(protected)/marca` | `platform_branding` | `0155` | `app/actions/settings/updateBranding.ts` | `lib/branding/instalacao.ts` |
| `app/admin/(protected)/google` | `platform_google_oauth` | `0201` | `app/actions/settings/updateGoogleOAuth.ts` | `lib/agenda/google/config.ts` |
| `app/admin/(protected)/meta` | `platform_meta_app` | `0257` | `app/actions/settings/updateMetaApp.ts` | `lib/channels/meta/app.ts` |
| `app/admin/(protected)/cadastro` | `platform_settings` | — | `app/actions/settings/updateSignupMode.ts` | `lib/auth/politica-de-cadastro.ts` |

### The seven properties of mold (all with evidence)

1. **Singleton by construction.** `id smallint primary key default 1` +
   `constraint …_singleton check (id = 1)` (`0201:44-49`). The second line is rejected
   by the bank, not by the discipline of whoever writes the query.

2. **RLS ON with ZERO policies, and grants revoked.**
   ```sql
   alter table public.platform_google_oauth enable row level security;
   revoke all on public.platform_google_oauth from anon, authenticated;
   grant select, insert, update on public.platform_google_oauth to service_role;
   ```
(`0201:57-60`) — the reasoning is in the migration header: the anon key goes to the
   browser; a "policy protected" table depends on the policy being right, a
   table without any policy and without grants **is not served by PostgREST at all**.

3. **Seat FIRST, `.env` as ROLLBACK FLOOR — never the other way around.**
   `configuracaoDoGoogle()` (`lib/agenda/google/config.ts:166-184`) reads the line, and just falls
   in `configuracaoDoAmbiente()` when it does not exist or cannot be deciphered. The written reason:
   *"otherwise, a forgotten env would silence the configuration made by the screen and the
   operator wouldn't understand why nothing changed."*
   And `.env` continues to be written because `agent.sh` reverses **only the image**, never the
   schema: rollback puts old code on new database **by construction**.

4. **The two sources DO NOT mix.** If the bank secret cannot be deciphered,
   `configuracaoDoGoogle()` falls for the **entire** environment, and does not use the `client_id` of
   bank with the secret of `.env` (`config.ts:174-180`). `lib/channels/meta/app.ts:31-37`
   measures the consequence of mixing: handshake accepted and **every** delivery dying in
   `401 invalid_signature`.

5. **Cache = PROCESS memo with TTL of 30 s, at `globalThis`, invalidated by writing.**
   ```ts
   const TTL_MS = 30_000;
   declare global { var __memoDoAppDoGoogle: {...} | null | undefined }
   export function invalidarCredencialDoGoogle(): void { globalThis.__memoDoAppDoGoogle = null; }
   ```
(`config.ts:104-119`). **In `globalThis` and not in a module `let`** because the Turbopack
   instantiates the same module twice in the same process — already measured in this repo. Nothing
   `unstable_cache`/`revalidateTag`: `lib/branding/instalacao.ts:25-33` records that
   `unstable_cache` has **zero** occurrences in the repo, with `revalidatePath` (9 files)
   as a positive control.

6. **Resolver NEVER launches.** `config.ts:141-148` and the
   `lib/branding/instalacao.ts`: a throw there is 500 on the entire screen (the solver
   mark runs at `app/layout.tsx`). Clone that did not apply the migration returns `42P01`,
   and this is treated as *"the bank didn't speak"*, with `logger.info`, not as an error.

7. **Gate `requirePlatformAdmin()` + `audit()` fire-and-forget, no organization.**
   `updateGoogleOAuth.ts:68` and `:108-130`. Three details that the mold has already paid for:
   `resourceId: null` (the natural key of the singleton is `1`, and `api_audit_log.resource_id`
   is `uuid` — `"1"` would burst at `22P02` in a write fire-and-forget, without symptoms);
   `metadata.campos` records **what** changed, **never the value**; and without `organizationId`,
   because the installation credential does not belong to any tenant.

8. **`upsert`, never `update`.** `updateGoogleOAuth.ts:95-100`: the line does not exist in a
   installation that you never configured, and a `update` would match zero lines **returning
   success** — the screen would say "saved" and nothing would be recorded (the failure mode of issue #144).

---

## 5. Current encryption

**There are two ciphers in the repo, and 0201 chose the first one explicitly** (`0201:33-41`).

### Cipher A — `pgcrypto` in the bank (the one 0201 uses)

- **How it is saved:** column `client_secret_encrypted bytea` (`0201:46`).
- **By whom:** `public.fn_encrypt_oauth(plaintext text) returns bytea`, `security definer`,
  `search_path` fixed at `'public','private','extensions','pg_temp'`
  (`supabase/migrations/20260718150000_0041_webhook_secret_encryption.sql:43-55`).
  The body is `pgp_sym_encrypt(plaintext, k, 'cipher-algo=aes256')`.
- **Where does the key `k` come from:** `private.fn_oauth_key()` (`0041:32-41`) —
  `coalesce( nullif(current_setting('app.nuvemshop_oauth_key', true),''),
             (select value from private.app_secrets where name='nuvemshop_oauth_key') )`.
  The GUC is override (VPS/psql/tests); the normal source is the table, because **o Supabase
  cloud does not allow `ALTER DATABASE … SET` of GUC custom (42501)**.
- **Who sows:** the kit, not the app —
  `hostgator-setup-kit/_common.sh:1034` does `insert into private.app_secrets … on conflict do update`,
  from `NUVEMSHOP_OAUTH_ENCRYPTION_KEY` to `.env`.
- **Guard:** `k` less than 32 characters → `raise exception 'NUVEMSHOP_OAUTH_ENCRYPTION_KEY ausente'`
  (`0041:46-52`). `revoke all … from public` in both functions, `grant execute … to service_role`
  (`0041:66-70`).
- **How TypeScript talks to her:** `lib/webhooks/secrets.ts:16-38` —
  `admin.rpc("fn_encrypt_oauth", { plaintext })` and `admin.rpc("fn_decrypt_oauth", …)`,
  **always via admin client**. Error declared contract: keyless encrypt returns
  `null` (caller decides), decrypt that fails returns `null` (never 500).
- **And the save REFUSES instead of degrading:** `updateGoogleOAuth.ts:83-89` — if the cipher does not
  is available, the answer is `ok:false`. The argument is written in line 46-49:
  dropping to plain text would change *"can't configure"* to *"is configured and
  unprotected"*, **and the second has no symptoms**.

### Cipher B — AES-256-GCM on Node (which 0201 REFUSED)

`lib/crypto/aes_gcm.ts`, key in `AI_CRED_AES_KEY` (32 bytes base64), writes ciphertext
+ IV(12) + tag(16) as three `bytea` in `ai_provider_credentials`. 0201 refused to use it
with two written reasons: **is within the scope of ORGANIZATION and is exposed by view**
(`ai_provider_credentials_safe`), and adopting it would be a **third cipher path** in a
module that already uses the first one.

> **Measured recommendation for the panel:** INSTALLATION credential → cipher A
> (`fn_encrypt_oauth`, `bytea`, `service_role`, save that refuses without key).
> ORGANIZATION Credential → cipher B, which already exists for this. Don't open a third one.
> And note the nice side effect: adopting the A cipher **gives reader** the
> `NUVEMSHOP_OAUTH_ENCRYPTION_KEY`, today invisible from inside TypeScript.

---

## 6. What I DIDN'T measure

1. **The classification into 5 categories is mine, in prose.** There is no classifier
   versioned version that reproduces it, and it is the only content of this report that does not leave
   a command. Three keys in particular **do not fit into any of the five** and were placed
   in BOOTSTRAP with the extended definition ("precondition established before any
   code run"): `INTERNAL_SECRET`, `WAHA_API_KEY`/`WAHA_HMAC_SECRET` and
   `UPSTASH_REDIS_REST_TOKEN`/`WACALLS_API_TOKEN`. Their real reason is something else: **the pair
   lives in `environment:` of ANOTHER container**, and the bank cannot reach the container. If this
   is a real category, it should be called *PAIRED- WITH-CONTAINER* and it has
   6 members.

2. **I didn't run anything.** No `pnpm typecheck`, `test:unit`, `test:db` or `e2e`. All
   report is static reading from SHA `b264bd2d6`. No statements here noted
   running.

3. **The module graph is static and may OVERESTIMATE.** It follows `import`/`export
   from`/`import()`/`require()` and resolves `@/` and `./`. It does not distinguish `import type`
   (removed during compilation) from value imports, does not understand `"use client"` (a module can
   be in the app graph without ever running on the server), and does not account for code splitting.
   A module in the graph is a **reachable** module, not necessarily **executed**.

4. **The graph may UNDERESTIMATE.** Dynamic import with computed path, and reading by
   alias (`source.META_APP_SECRET`) escape both probes. I found 2 cases by chance;
   I didn't sweep the entire class.

5. **I didn't measure the 84 worker knobs one by one.** I counted them and measured the intersection (12), but the
   migrability classification only covers the 64 of `lib/env.ts`. The `QUEUE_*`,
   `CRON_*`, `TOOL_BREAKER_*`, `LEAD_RECALL_*` etc. are exactly the kind of thing a
panel would like to expose **e which is read in `loadEnv()` of boot** — that is, the
surface where silent failure mode is the rule, not the exception.

6. **I did not measure `.env.example` nor `install.sh`.** The census is from the schema; the set of
keys that the installer **writes** to the client's `.env` is another set, and it is this that
defines what the panel must know how to preserve. `install.sh` writes `.env` with
truncation (`} > .env`), which already cost a handy key (see the header of
   `RESEND_API_KEY` em `lib/env.ts:259-271`).

7. **I did not measure the rollback path.** The statement "`.env` is the rollback floor" is
quoted from the headers of 0155/0201, not verified by running `agent.sh`.

8. **I did not measure whether the tables `platform_*` are in `supabase/baseline.sql`.** The doctrine
requires migration **+** idempotent appendage in baseline; I checked the migration, not the
appendix. Command to check:
   `grep -n "platform_google_oauth\|platform_branding\|platform_meta_app" supabase/baseline.sql`

9. **I didn't measure `lint:channels`.** `lib/agenda/google/config.ts:156-162` warns that it
prohibits naming a provider outside of `lib/channels/` and that **reads comments like reading code**.
A dashboard that lists AI providers by name might bump into it.

10. **I have not checked the reader list against an independent probe.** The column number
"no readers" comes from A regex. There is no cross control, and the memory
`feedback_sonda_cega_repetida` tells you exactly what this is worth.

### The 20 keys command outside the schema (section 0)

```bash
python3 - <<'PY'
import os,re,subprocess
keys=set(re.findall(r"^  ([A-Z][A-Z0-9_]*):",
    re.sub(r"^\s*//.*$","",re.sub(r"/\*.*?\*/","",
      open("lib/env.ts",encoding="utf-8").read(),flags=re.S),flags=re.M),flags=re.M))
pat=re.compile(r"process\.env\.([A-Z][A-Z0-9_]{2,})\b|process\.env\[['\"]([A-Z][A-Z0-9_]{2,})['\"]\]")
out={}
for f in subprocess.run(["git","ls-files"],capture_output=True,text=True).stdout.split():
    if os.path.splitext(f)[1] not in (".ts",".tsx"): continue
    if f.startswith(("tests/","scripts/","evidence/")) or ".test." in f or ".spec." in f: continue
    for m in pat.finditer(open(f,encoding="utf-8").read()):
        k=m.group(1) or m.group(2)
        if k not in keys: out.setdefault(k,set()).add(f)
for k in sorted(out): print(k, sorted(out[k])[0])
print("TOTAL:", len(out))
PY
```
