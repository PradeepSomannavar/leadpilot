# Problems and pitfalls — the catalog of what has happened in real installations

Each item has the symptom as the person describes it, the cause, and the command. Those that say "the code already
fixes it" were fixed in `hostgator-setup-kit/install.sh` or in `docker-compose.prod.yml`;
if they still appear, the installation is on an old version (`bash hostgator-setup-kit/healthcheck.sh`
shows the version) — update before hunting for another cause. The cited issues were measured on v1.17.0.

The `docker compose` commands below assume the clone folder. On a VPS with its own proxy
(`REVERSE_PROXY=traefik` in `.env`), add `-f docker-compose.traefik.yml` to all of them.

## Site and certificate

**"The site does not open" / "no padlock" / "not secure".** The certificate is only issued when the domain
points to the VPS **and** ports 80/443 are open. Check both sides:

```bash
getent ahosts crm.exemplo.com.br | awk '{print $1}' | sort -u   # para onde o domínio aponta
curl -s https://api.ipify.org                                    # o IP desta VPS
ss -tlnp | grep -E ':80 |:443 '                                  # quem está nas portas
ufw status                                                       # firewall do sistema
```

After DNS takes effect: `docker compose -f docker-compose.prod.yml restart caddy`. Remember the hosting
**panel's** firewall — it blocks before `ufw`.

**Cloudflare with the orange cloud.** The domain resolves to Cloudflare IPs, the installer says it
"does not point here", and the certificate is not issued. Leave the cloud **gray** ("DNS only") at least until the
padlock appears (`docs/runbooks/waha-hostgator.md` and `docs/runbooks/cloudpanel.md` record the same).

**`404 page not found` with every container "healthy"** (VPS with its own Traefik/Nginx): the app
came up without the routing labels because `up -d` was run with only `docker-compose.prod.yml`.
Bring it up again with **both** files (see `scripts-do-kit.md`). Runbook: `docs/runbooks/deploy.md`.

## The app

**App restarting in a loop.** Almost always a key is missing from `.env`:

```bash
docker compose -f docker-compose.prod.yml logs --tail=100 app | grep -A3 '\[env\] Falha de validação'
```

The line says **which** variable is missing. Fix `.env` and `docker compose -f docker-compose.prod.yml up -d app`
— do not start the installation over.

**"Almost there — the app is not responding"** at the end of the installation: same thing, fix it and bring it up; do not run
`down -v`.

**Automations and follow-ups never trigger.** The cron that drains the queue is not installed (very old
installation or `crontab` removed). `crontab -l | grep event-log-drain` should show a line; if
not, `bash hostgator-setup-kit/update.sh` reinstalls it. Test by hand:
`source .env && curl -s -H "Authorization: Bearer ${INTERNAL_SECRET}" "${NEXT_PUBLIC_APP_URL}/api/v1/cron/event-log-drain"`
— expect JSON with `"scanned"`.

## Database (Supabase)

**"Network unreachable" / "could not translate host" when applying the schema.** The connection string is the
**Direct connection** (IPv6 only; the VPS is IPv4). Switch to the **Session pooler** in URI mode — host
`aws-N-<região>.pooler.supabase.com`, user `postgres.<ref>`. The installer recognizes Direct
by the host `db.<ref>.supabase.co` and refuses it. (Self-hosted Supabase, installed by you: use your
pooler's string; the installer tests the connection for real, so the error appears immediately.)

**"type public.vector / citext does not exist".** Extensions are missing — the installer already creates them
(`vector`, `citext`, `pg_trgm` in the `public` schema). If you run the schema by hand, create them first.

**Many "already exists" / "multiple primary keys" during an update.** Expected and harmless: the
`baseline.sql` is re-applied in full and is idempotent; `update.sh` filters that noise and only alerts on
real errors.

**"deadlock detected" or "connection to server was lost" during an update.** The database lost a contention
with the CRM while it was running, or the connection dropped. Whoever updates from a version that already has the new pass (see in the CHANGELOG which one brought it) sees `update.sh` re-apply by itself, up to 3 passes; a warning only remains if it does not
heal, and then the end of the output says "banco NÃO terminou limpo" and shows
`bash hostgator-setup-kit/update.sh --to <tag> --force` — repeating it at a quiet time completes the database
(it redoes the whole update, with backup). Do not restore the backup because of this. Through the UI button
the warning does not appear: read `.update.log` in the project folder.

**"must be owner" / "permission denied" during an update.** Repeating does NOT heal it: the `.env` connection is not the
database owner (the typical case is self-hosted Supabase with a smaller role). Declare `SUPABASE_DB_ADMIN_URL` in
`.env` and repeat with `--force`. The end of `update.sh`'s output already says this.

**Up to three "could not create unique index" (`ai_kbv_version_unique`, `ai_kbv_one_active_per_agent`,
`ai_knowledge_sources_unique_per_agent`).** A false warning from updates before that fix, for those who have
Acervo materials linked to an agent (the first and second appear with two materials from the same
agent; the third, with two ACTIVE ones of the same type): the installer tried to recreate old rules that
it deletes right afterwards. No data is wrong — do not delete anything. It goes away in the next update.

**Empty model selector when creating an AI agent.** The model seed did not land (old installation).
`bash hostgator-setup-kit/update.sh` re-applies the baseline, which carries the insert.

## Access, password, e-mails

**"Forgot my password" with a link to `localhost:3000`** (issues #431/#426): the Supabase project's Site URL
was never configured (installation without the token). With the token:
`export SUPABASE_ACCESS_TOKEN=sbp_... && bash hostgator-setup-kit/brand-emails.sh`. Without a token: in the
Supabase panel, Authentication › URL Configuration → `Site URL = https://DOMÍNIO`,
`Redirect URLs = https://DOMÍNIO/auth/confirm`.

**E-mails in English, without branding.** Same fix as above — `marca-emails.sh` uploads the templates with the
branding and color.

**Invite does not arrive by e-mail.** Without `RESEND_*` sending is disabled and the acceptance link appears
on the invite screen itself — copy it and send it yourself. With Resend, the sender must be from a
domain **verified** there.

**Locked out / lost the authenticator.** `bash hostgator-setup-kit/reset-password.sh <email>` and
`bash hostgator-setup-kit/reset-mfa.sh <email>`.

**"user already exists" (422) when creating the owner.** Normal on a second run: the installer is
idempotent and finds the user by e-mail.

## WhatsApp

**QR code does not appear / does not connect.** `docker compose -f docker-compose.prod.yml logs --tail=80 waha`.
Check that the number is not logged in on another computer and leave the phone app already open on
Linked devices before clicking (the QR code expires in minutes; there is a "Gerar novo QR Code" button).

**"Conectar novo WhatsApp" in Conexões never completes, the card stays "Parado"** (issue #667, on
v1.17.0): the generated session name exceeded 54 characters, and WAHA refuses it with 400. The
**onboarding** uses a short name and works — connect through it. Fixed on `main` on Sep 10
(PR #658): applies to those still on v1.17.0 until they update to the next version.

**WAHA returns 401.** The WAHA key goes to the container with the `sha512:` prefix; the compose file already does
that. If you edited `WAHA_API_KEY` by hand, run the installer again to rewrite the pair.

**The same person turns into several chats / my send shows up as "Contato NNN".** Old unification bug;
today's baseline deduplicates on its own during the update (`update.sh`), then restart the app.

## Installation and update

**The installer required a "valid" AI key and stopped** (issue #670, **resolved**): the documentation
said you could leave it empty and register it later, but the installer did not accept that — you had to
get the key first (OpenRouter is the fastest way to create one). Now the key is optional:
you can install without it and register it later under IA › Credenciais; the final screen reminds those who skipped it.
Applies to those who update to the next version.

**Telemetry enabled without anyone choosing it** (issue #668): happens when `.env` was copied from
the example. To disable: `SENTRY_DSN=off` in `.env` and `docker compose -f docker-compose.prod.yml up -d`.
Installations older than the next version show a banner stating "by default errors are
sent" — the question's default is **not** to send; the banner was fixed to state the choice made.

**`--yes` installed on the `stable` channel instead of a version.** The `.env` copied from the example brought
`APP_IMAGE=...:stable`. Check `grep -E '^(APP|WORKER|SCHEDULER)_IMAGE=' .env`; to pin a
version, `bash hostgator-setup-kit/update.sh --to v1.17.0 --force` (the latest published tag
appears at github.com/melgarafael/DeskcommCRM/releases).

**`update.sh` refused with code 3.** It could not confirm what is newer (shallow clone
without internet access to GitHub, or the requested version is older than the installed one). **Nothing was touched.** Try
again with internet; going back in time is only with `--force`, on purpose.

**Old installation without the "Atualizar agora" button.** Run `bash hostgator-setup-kit/update.sh`
**twice**: the first is still the old script, the second installs the agent cron.

**Windows: the schema fails the self-check (`md5`) right at the start.** Clone made with `core.autocrlf`
converting line endings. The repo already pins `LF` for `.sql`; on an old clone, `git config core.autocrlf false`
and clone again.

## A proxy already on the VPS (Hostinger, Coolify, Dokploy, CapRover, CloudPanel)

The installer detects a **Traefik** publishing ports 80/443 and writes `REVERSE_PROXY=traefik`.
In host mode (Hostinger) it **asks** — answer `s`, or put the variable in `.env` for
`--yes`. Host Nginx/Apache (CloudPanel, cPanel) is **not detected**: prepare `.env` with
`REVERSE_PROXY=traefik` and the right network/entrypoints beforehand, following `docs/runbooks/cloudpanel.md`.
Never disable the hosting proxy to "free the ports" — that breaks the panel's automations.

## Behind NAT (Cloudflare Tunnel)

If the VPS has no reachable public IP — it is behind NAT or CGNAT, or the network forbids inbound —
Caddy never obtains a certificate and the domain does not open. The way out is **Cloudflare Tunnel**: a
container opens an outbound connection to Cloudflare, which then serves the domain. No inbound
port is needed.

In `.env`:

```env
REVERSE_PROXY=cloudflared
CLOUDFLARE_TUNNEL_TOKEN=<token do túnel>
```

In the panel (Zero Trust > Networks > Tunnels): create the tunnel, copy the token, and under **Public
Hostnames** point the domain at `http://app:3000` (name `app`, not `https`, not the host's
IP). Put `DOMAIN`, `NEXT_PUBLIC_APP_URL`, and `NEXT_PUBLIC_ADMIN_URL` on the same hostname.

In this mode the 403 Caddy gave to `/api/v1/webhooks/waha` does not exist; what refuses what arrives
at the edge is the app itself. Blocking the path in the WAF too (`Security > WAF > Custom rules`) is an extra
layer, optional. Sender signature checking is off by default (`/admin/sistema`).
Details in the header of `docker-compose.cloudflared.yml`.

**It does not work on single-server** (Supabase on this same VPS): the installer refuses, because the Supabase
APIs depend on Caddy.
