# DeskcommCRM self-hosted — VPS installation (with AI agent)

> Open source sales operating system with integrated AI SDR agent
> (WhatsApp via WAHA) — for any business that sells by talking.
> This guide goes EVERYTHING on a VPS with `docker compose`: web app, server worker
> agent, WAHA and proxy with automatic HTTPS. Estimated time: ~30 min.

## What do you need first

| Item | Where to get it |
|---|---|
| Linux VPS (2 vCPU / 4 GB+) with Docker | any provider |
| A domain pointing to the VPS (A record) | your DNS |
| Project **Supabase** (the free plan serves; follow the quota in Settings → Usage — see [cost runbook](../runbooks/custo-e-cota-do-supabase.md)) | supabase.com — is the Postgres+Auth+Storage of CRM |
| Key **Anthropic** (or register BYOK later on the screen) | console.anthropic.com |
| A number of WhatsApp for the agent | any chip/cell phone |

> **Why Supabase and not a Postgres in compose?** CRM uses Auth, Storage and
> RLS from Supabase natively. The supported path is a Supabase project (cloud,
> free tier) — simple, with managed backups. Self-hosted Supabase also
> works, but is not covered by this guide.

### Supabase project region

Create the project in the region **closest to the VPS that runs compose** — VPS in Brazil → `South America
(São Paulo)`; in the US or Europe, choose the closest Supabase region (`us-east-1`,
`eu-central-1`). The app, the agent worker and WAHA consult the database on each screen and each message:
placing the database and VPS on different continents adds tens of milliseconds per round trip throughout
operation. **The region cannot be changed after creating the project** — changing it requires creating another project and
migrating the data.

## 1. Clone and configure

```bash
git clone https://github.com/melgarafael/DeskcommCRM.git && cd DeskcommCRM
cp .env.hostgator.example .env   # o template de produção (o .env.example é o de dev)
```

Edit `.env` and fill in (minimum):

- **Supabase** (Settings → API of your project): `NEXT_PUBLIC_SUPABASE_URL`,
  `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
  > Optional: `SUPABASE_SERVER_URL`. Only when your Supabase runs **the same
  > app network** (Kong, self-host) — fill in the internal address
  > (e.g. `http://kong:8000`) and requests from the **server** start to use
  > this short path, which doesn't need to go online. The internal address
  > does not replace the public one: the browser continues talking to it (Auth, Realtime
  > e Storage), and this is where the links that the app delivers come from — media, avatar,
  > PDF from LGPD and the login redirect with Google. Empty, everything works as
  > before.
- **Direct database connection** (Settings → Database → connection string): `SUPABASE_DB_URL`
  > This is the **app** connection. Who changes the **schema** — `create extension`, the
  > `baseline.sql`, the owner's promotion, the backup's `pg_dump` — it could be something else:
  > `SUPABASE_DB_ADMIN_URL`. It is **optional** and, empty, everything runs from the top
  > (this is the case with the cloud: the pooler string is already privileged). Fill in when
  > o Postgres is **your** and the top one is a smaller role — see §2.
- **Domain**: `DOMAIN`, `NEXT_PUBLIC_APP_URL=https://SEU_DOMINIO`,
  `WAHA_WEBHOOK_BASE_URL=http://app:3000`
  > Stack's WAHA calls the app via Docker's internal network — never via
  > domain: The webhook global route only serves the internal network.
  > Running WITHOUT TLS (e.g. `http://IP:PORTA`, without Caddy)? Stick
  > `NEXT_PUBLIC_APP_URL` start with `http://` — the session cookie stops
  > becomes `Secure` automatically and the login works. With `https://`, `Secure`
  > always on.
  >
  > In `http://` the app works 100%: the three Web APIs that disappear out of
  > secure context are handled (cookie `Secure`, `crypto.randomUUID` and
  > `navigator.clipboard` — copy buttons use fallback). Even so,
  > HTTPS via Caddy is the production recommended: closes the entire family of
  > unsafe context constraints at once.
- **Secrets** (manage with `openssl rand -base64 32` each): `INTERNAL_SECRET`,
  `INTERNAL_CRON_SECRET`, `CPF_ENCRYPTION_KEY`, `AI_CRED_AES_KEY`,
  `WAHA_BYO_ENCRYPTION_KEY`, `IMPERSONATE_COOKIE_SECRET`, `LGPD_SIGNING_KEY`, `SRH_TOKEN`
- **WAHA**: `WAHA_API_KEY` (create one), `WAHA_API_KEY_SHA512`
  (`echo -n "$WAHA_API_KEY" | shasum -a 512 | awk '{print $1}'`), `WAHA_HMAC_SECRET`
- **IA**: `ANTHROPIC_API_KEY` (or leave it empty and register the key later in
`/app/ai/credentials` — is encrypted in the database)

## 2. Apply the schema to Supabase

```bash
# uma vez, do seu computador ou da VPS (precisa do psql):
# projeto Supabase NOVO: habilite antes as extensões que o schema usa
DDL="${SUPABASE_DB_ADMIN_URL:-$SUPABASE_DB_URL}"   # a do dono do banco, se houver
psql "$DDL" -v ON_ERROR_STOP=1 -c \
  'create extension if not exists vector with schema public;
   create extension if not exists citext with schema public;
   create extension if not exists pg_trgm with schema public;'
psql "$DDL" -v ON_ERROR_STOP=1 -f supabase/baseline.sql
```

`baseline.sql` is idempotent — creates the entire CRM + agent tables
(migrations 0001→current). To **upgrade** an existing installation, run the same
command again, **with the same flag**: re-applying does not make an error.

This became true on 2026-08-13 (issue #184). Previously the file was
only partially idempotent — the tables had `IF NOT EXISTS`, indexes, constraints and
policies no —, and re-applying with `ON_ERROR_STOP=1` stopped at
`multiple primary keys for table "ai_agent_runs"`. Without the flag it would come out "green" with 301
errors inside, and four of them caused an RLS change to **not reach** the clone.
The gate that proves this is the job `invariants`, which now re-applies with the flag.

> **Using Postgres itself instead of Supabase?** Apply BEFORE
> `scripts/selfhost-prelude.sql` (roles/schemas/extensions that the dump assumes).
> Limit: auth/storage become stubs — app login requires Supabase real; the
> worker/agent works fully.

Also create a dedicated worker role (safer than using the superuser):

```sql
create role agent_worker login password 'TROQUE-ESTA-SENHA' bypassrls;
grant usage on schema public to agent_worker;
grant select, insert, update, delete on all tables in schema public to agent_worker;
grant usage, select on all sequences in schema public to agent_worker;
grant execute on all functions in schema public to agent_worker;

-- Funções e tabelas criadas por migration FUTURA nascem sem os grants acima;
-- só os objetos que já existem no momento deste bloco os recebem. O
-- `update.sh` re-aplica o `baseline.sql`, que re-emite default privileges só
-- para postgres/anon/authenticated/service_role — agent_worker fica de fora.
-- Espelhe a mesma convenção (`FOR ROLE "postgres"`) para que todo objeto que
-- o dono criar a partir daqui já nasça alcançável pelo worker:
alter default privileges for role "postgres" in schema public grant execute on functions to agent_worker;
alter default privileges for role "postgres" in schema public grant usage, select on sequences to agent_worker;
alter default privileges for role "postgres" in schema public grant select, insert, update, delete on tables to agent_worker;

-- A auditoria é só-inclusão para todo papel: o worker grava e lê
-- `api_audit_log`, nunca altera nem apaga. O `baseline.sql` reafirma isto a
-- cada `update.sh` (migration 0525), com o nome que o papel tiver.
revoke update, delete, truncate on table public.api_audit_log from agent_worker;
```
If the role of the **owner** in your installation is not `postgres` (e.g. you use a
superuser with another name), replace `for role "postgres"` with his name in the
lines `alter default privileges` — that's who `baseline.sql` runs as, and that's who
role that the default ACL follows.

Point `SUPABASE_DB_URL` from `.env` to her — and leave the **owner** connection in
`SUPABASE_DB_ADMIN_URL`. Before, this was an irrelevant recommendation: the
`install.sh` and `update.sh` used the SAME string for the app and schema, and
whoever followed this paragraph saw `baseline.sql` fail due to lack of permission —
with the output of editing `.env` in hand between one step and another (issue #192).

To check who's who in your installation, without believing this text:

```bash
# cada linha diz "chamada ao Postgres → com qual string"
grep -nE '(psql|pg_dump) "' hostgator-setup-kit/*.sh
```

`url_do_schema` (in `hostgator-setup-kit/_common.sh`) is the resolution: use
`SUPABASE_DB_ADMIN_URL` e, ausente ou vazia, cai em `SUPABASE_DB_URL`.

Two consequences that are worth knowing before choosing where to declare:

- `docker-compose.prod.yml` passes the entire `.env` to `app`, `worker`
and, with telephony, to `voice-agent` (`env_file: .env`), and every service that
receives `.env` neutralizes it at `environment:` — declaring it there does not expose it. To avoid leaving it in the file, just pass it in the command:
  `SUPABASE_DB_ADMIN_URL='...' bash hostgator-setup-kit/install.sh`.
- On the other hand, `update.sh` runs **alone** (cron of `agent.sh`) and it is he
which delivers new migration to the clone. Without the key at `.env`, each update
needs your hand. Conscious choice, not carelessness.

`install.sh` **never records** `SUPABASE_DB_ADMIN_URL` on `.env` — if she is
There, you put it there.

## 3. Subir

```bash
docker compose -f docker-compose.prod.yml up -d
```

> The app image comes ready from GHCR (`APP_IMAGE` in .env). To build
> locally (fork/no registry): add `-f docker-compose.build.yml` and
> run `... build` before `up` (needs ≥4 GB RAM; ~15-25 min).

Sobe: `caddy` (automatic HTTPS via Let's Encrypt) → `app` (CRM) → `worker`
(agente 24/7) → `waha` (WhatsApp) → `redis`/`srh` → `scheduler` (crons).

Confira: `docker compose -f docker-compose.prod.yml ps` — tudo `healthy`.
O worker loga `agent-engine pronto` (`docker compose logs worker`).

## 3.5 Auth emails (create account and recover password)

The app has self-service signup (`/signup`) and password recovery
(`/login/forgot`). Both depend on the Supabase Auth transactional email
arriving with link to `https://SEU_DOMINIO/auth/confirm`.

**The automatic path (recommended):** with an exported Personal Access Token,

```bash
export SUPABASE_ACCESS_TOKEN=sbp_...      # supabase.com/dashboard/account/tokens
bash hostgator-setup-kit/marca-emails.sh
```

It uploads the subject and body of the two emails **with the brand of your installation**
(`APP_NAME` of `.env`), configures `Site URL` and `Redirect URLs`, and **rereads what
recorded** to prove that the API accepted. `install.sh` already calls you alone
when the token is in the environment. Without the token, it prints the manual step and exits
without breaking anything.

**The manual path:** in the Dashboard →

1. **Authentication → Sign In / Up**: habilite *Allow new users to sign up* e
keep *Confirm email* turned on. **Exception:** with installation on
"Registration by invitation only" (`/admin/cadastro`), **turn off** *Allow new
users to sign up*. Connected, anyone creates an account directly on Supabase with the
public key that goes to the browser, bypassing the CRM (#1653). THE
invitation continues to work: with the public registration closed, the app creates the
guest account via admin API, on the server. Returned to "open" or
"with approval"? Please call again, otherwise registration via the screen will fail.
2. **Authentication → URL Configuration**: `Site URL = https://SEU_DOMINIO` and
add `https://SEU_DOMINIO/auth/confirm` in *Redirect URLs*.
3. **Authentication → Email Templates**: troque o link dos templates
*Confirm signup* and *Reset password* for the server-side flow:

   ```html
   <!-- Confirm signup -->
   <a href="{{ .RedirectTo }}&token_hash={{ .TokenHash }}">Confirmar e-mail</a>
   <!-- Reset password -->
   <a href="{{ .RedirectTo }}&token_hash={{ .TokenHash }}">Redefinir senha</a>
   ```

⚠️ **`&`, never `?`.** The app already sends `.RedirectTo` with `?type=` built in
(`app/actions/auth/signUp.ts` and `requestPasswordReset.ts`), then a `?`
here it produces `...?type=signup?token_hash=...`: the browser stops recognizing
`token_hash` as a parameter (it becomes part of the value of `type`) and
`/auth/confirm` sends the user to `/login?error=link_invalido` — with the
correct link. This section taught the form with `?` until 2026-08-14, and the
Supabase production project had it recorded: whoever followed the recipe
   reproduziu o defeito.

The link opens the **Confirm access** screen, with the **Continue** button, and is
purpose: the token is for single use, and link checkers (Safe Links do
Hotmail/Outlook, corporate email gateways) open each link upon delivery.
When opening the link, the token was already spent, these people received "invalid link
or expired" on the click itself. The button is now the one who spends the token.

4. **own SMTP** (Authentication → SMTP): Supabase's built-in sender has
low limit (~2 emails/h) — configure Resend/SES/etc. for production.
This is about sending VOLUME: editing the email body **does not** require SMTP
own (measured on 2026-08-14: `PATCH /v1/projects/{ref}/config/auth` with
`mailer_templates_*` responds 200 and persists in a project with
   `smtp_host: null`).

**GoTrue self-hosted:** equivalente por env:
`GOTRUE_DISABLE_SIGNUP=false` (`true` in "invitation only", for the same reason as
step 1; in the official self-hosted Supabase the `.env` key is `DISABLE_SIGNUP`.
In the single server kit, `update.sh` writes this key itself from the
installation mode. The exchange made at `/admin/cadastro` only reaches Supabase in
next update, both ways),
`GOTRUE_MAILER_AUTOCONFIRM=false`,
`GOTRUE_SITE_URL=https://SEU_DOMINIO`,
`GOTRUE_URI_ALLOW_LIST=https://SEU_DOMINIO/auth/confirm`,
`GOTRUE_SMTP_{HOST,PORT,USER,PASS}` e
`GOTRUE_MAILER_TEMPLATES_{CONFIRMATION,RECOVERY}` pointing to the **routes of
own app**:

```bash
GOTRUE_MAILER_TEMPLATES_CONFIRMATION=https://SEU_DOMINIO/email-templates/confirmation
GOTRUE_MAILER_TEMPLATES_RECOVERY=https://SEU_DOMINIO/email-templates/recovery
GOTRUE_MAILER_SUBJECTS_CONFIRMATION="Confirme seu e-mail · SUA MARCA"
GOTRUE_MAILER_SUBJECTS_RECOVERY="Redefinir sua senha · SUA MARCA"
```

The app serves the template with branding resolved from the **database** — so changing the name,
color or logo in **Settings › Brand** reaches the email alone, within 10
minutes (`GOTRUE_MAILER_TEMPLATE_MAX_AGE`), without restarting anything and without running
script.

> ⚠️ **Must be URL `http(s)`. File path does NOT work — and fails
> calado.** GoTrue pastes what doesn't start with `http` at the end of `SITE_URL` and does
> um GET (`supabase/auth` v2.196.0,
> `internal/mailer/templatemailer/template.go:456`). Point to
> `/opt/.../confirmation.html` makes him look for it
> `https://SEU_DOMINIO/opt/.../confirmation.html`, receive the HTML of the
> login and **send this to the customer's inbox**. Measured in
> 2026-09-09 on a real install: Gmail marked it as phishing.
>
> This section mandated exactly that until 2026-09-10. If you followed the version
> old, replace the two variables with the URLs above.

`bash hostgator-setup-kit/marca-emails.sh --render-em <dir>` continua existindo
to **inspect** the HTML first, or for those who prefer to serve the templates by
your own — in your own HTTP path, never as a file path.

## 4. Conectar o WhatsApp

1. Go to `https://SEU_DOMINIO/app` and create your account/organization.
2. Go to **Connections** → add number → scan the QR with WhatsApp from
agent number (Connected devices → Connect device).
3. The status becomes **WORKING**. (If stuck at SCAN_QR_CODE, generate new QR — the
worker watchdog maintains synchronized status on its own.)

## 5. Create the agent (all via the screen)

1. **AI Agents → New agent**: name, persona (system prompt), model,
credential, the connected number, tools (reading leads/pipelines
etc.) and handoff keywords.
2. **Publish**. From the next turn onwards, the agent responds with this configuration.
Edit creates new version; publish swap by pointer; reverting is one click.
3. Send WhatsApp from another number to the connected number — the response
appears in **Inbox** with the IA badge.

## 6. Operation

- **Daily backup** (from your crontab on the VPS):
  `0 3 * * * /caminho/repo/scripts/backup-db.sh /var/backups/deskcomm`
(restore with
  `pg_restore --clean --no-owner -d "${SUPABASE_DB_ADMIN_URL:-$SUPABASE_DB_URL}" arquivo.dump`
— `--clean` drops and recreates objects, which requires the database owner)
- **Flywheel** (auto-melhoria): o worker julga conversas reais a cada 6h
(`FLYWHEEL_INTERVAL_MS`) and writes prompt improvement PROPOSALS in
`flywheel_distiller_proposals`. Nothing is applied alone: review and paste the
bullet in the on-screen agent prompt, publishing a new version.
- **Update**: `bash hostgator-setup-kit/update.sh` — it pulls the published tag,
  re-apply `baseline.sql` (idempotent), go up and back up first. Do not use
  `up -d --build`: this rebuilds on your machine instead of pulling the image
  tested, and **in a VPS with its own reverse proxy, `up -d` needs both
  compose files** — omitting `-f docker-compose.traefik.yml` recreates the
  container without routing labels and the entire domain starts responding
  404, with the container `healthy`. Behind NAT (or CGNAT, or no entry network),
  declare `REVERSE_PROXY=cloudflared` in `.env` and use the Cloudflare Tunnel — see
  `docs/runbooks/deploy.md` §5.

## Troubleshooting

| Symptom | Probable cause | Repair |
|---|---|---|
| Agent response is `queued` | session mirror diverged from WAHA | watchdog reconciles and resends itself in ≤2 min; see `docker compose logs worker | grep watchdog` |
| Publish fails with `channel_session_offline` | session is not WORKING | reconnect the number in Connections |
| Duplicate turn | two dispatch consumers | ensure `AGENT_DISPATCH_CONSUMER=engine` (default) — the native cron becomes a no-op |
| Worker doesn't go up: "absent harness schema" | baseline not applied | run step 2 |
