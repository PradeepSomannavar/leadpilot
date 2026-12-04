# DeskcommCRM — Installation Kit (HostGator)

This kit uploads **DeskcommCRM** to your HostGator VPS server. You have two paths:

> **You don't even have a server yet?** Start with `comecar.sh` — it runs **on your computer**, before
> de VPS exist, and answers the question that stops everyone at the beginning: *what do I need
> hire?* He names the plan (VPS Turing, 2 vCPU / 4 GB — Cartesius can't handle the
> WhatsApp), opens the page if you want, and returns the exact command in your case. After
> a VPS exists, the path is `install.sh` from below.
>
> ```bash
> bash comecar.sh
> ```

> **Other accommodation?** The kit is made for HostGator (it is the project's partnership and the way
> tested end to end), but runs on any VPS **x86_64/amd64 or ARM64/aarch64** with Docker. If yours already comes with a
> **own reverse proxy** occupying ports 80/443 — case of Hostinger, Coolify, Dokploy
> and CapRover —, the installer **detects this on its own** and publishes the CRM through it instead
> of trying to climb a Caddy that wouldn't fit. See
> [VPS that already comes with its own proxy](#vps-que-já-vem-com-proxy-próprio-hostinger-coolify-dokploy).

## 🤖 Easy way: let the code wizard do it

1. Hire a **VPS at HostGator** and access it via SSH.
2. Clone the repository (`git clone --depth 1 https://github.com/melgarafael/DeskcommCRM.git deskcommcrm`)
and open the folder in **Claude Code, Codex, Cursor, OpenCode or Antigravity** inside the VPS —
or just throw this folder in the chat: `CLAUDE.md` here will clone it and open the guide.
3. Say: *"install DeskcommCRM for me"*. The `deskcomm-instalar` guide walks you through everything —
create the database, generate the passwords, upload the CRM and help you connect WhatsApp.

## ⚙️ Manual way: one command

Inside the VPS:

```bash
bash install.sh
```

> **VPS without Docker?** The installer resolves it. If he doesn't find Docker, he **asks**
> before and installs via `get.docker.com` — the official Docker installer, which runs as
> root, as their documentation states. With `--yes` he continues without asking, which is the
> contract like this. If you prefer to install it yourself, reply `n` and run
> `curl -fsSL https://get.docker.com | sh` before.

The installer asks what it needs (domain, Supabase keys, AI provider
— the key can be left for later —, admin email/password), generates the rest and uploads everything.

> Non-interactive mode: copy `.env.hostgator.example` (from repository) to `.env`,
> preencha, e rode `bash install.sh --yes`.

## Create Supabase automatically (optional)

Creating the project in the browser and copying the 4 credentials is the longest step in the process.
installation — and the easiest thing to make a mistake (copying the *Direct connection*, which is IPv6-only and
does not connect from a VPS IPv4, it is the most common trap). You can skip all of this:

```bash
export SUPABASE_ACCESS_TOKEN=sbp_...        # supabase.com/dashboard/account/tokens
bash install.sh                             # cria o projeto e segue a instalação
```

`install.sh` calls provisioning itself when it finds the token and
credentials still empty — the 4 variables enter the flow without copying and pasting.
To create just the project, without installing, the script also runs alone:

```bash
bash supabase-provision.sh "Nome do Projeto" sa-east-1 >> .env
```

The second argument (or `SUPABASE_REGION`) is the project region: use the **closest to the VPS** —
`sa-east-1` in Brazil, `us-east-1` or `eu-central-1` in the USA/Europe. She **doesn't change after**
criado o projeto.

The script creates the project, **waits for the database to become `ACTIVE_HEALTHY`** (new project does not
born ready), searches for the keys and **discovers the pooler host by testing real connection** in
instead of guessing. Prints the 4 lines ready to paste into `.env`.

⚠️ **The token is a master key** — gives access to all projects in the account. It is read from
environment and never recorded on disc. Installing for third parties, use the CUSTOMER token, or
Run the script on your machine and take only the 4 credentials to its server.

⚠️ **Free plan: 2 projects per user**, counted in all organizations where he is
Owner/Admin. You cannot host multiple clients on a single account.

## What do you need first

| Item | Where to get it |
|---|---|
| VPS (Docker) | HostGator — VPS with Docker (n8n/OpenClaw/GatorClaw). Other hosts with Docker also work — if yours already has its own proxy on ports 80/443, [see here](#vps-que-já-vem-com-proxy-próprio-hostinger-coolify-dokploy) |
| Domain | Domain registration (aim an A-record for the VPS IP) |
| Database | Free account at [supabase.com](https://supabase.com) (3 keys + connection string) |
| AI | [Anthropic](https://console.anthropic.com) key — optional: you can install it without it and register later via the screen (IA › Credentials) |
| WhatsApp | Your number — connected by QR code on onboarding |
| Supabase token (optional) | [supabase.com/dashboard/account/tokens](https://supabase.com/dashboard/account/tokens) — with it the installer configures the access email links on its own. **It is not saved:** it is used once and disappears with the process |

> **Without this token, one step remains manual — and it matters.** Emails from
> "I forgot my password", registration confirmation and invitation acceptance are displayed
> with the address in **Authentication → URL Configuration** of your
> project Supabase. He is born as `http://localhost:3000`, which only exists in
> developer's machine — then the link arrives broken for everyone, and
> no one can reset their own password.
>
> If you skip the token, the installer ends up telling you exactly what
> fill in, with your domain already written. If you prefer to do it now:
>
> - **Site URL:** `https://SEU_DOMINIO`
> - **Redirect URLs:** `https://SEU_DOMINIO/auth/confirm`

## VPS Requirements

- **Architecture x86_64/amd64 or ARM64/aarch64.** Images DeskcommCRM are published for
  `linux/amd64` e `linux/arm64`; o instalador seleciona a variante oficial ARM64 NOWEB do WAHA.
The mode with Supabase self-hosted on the same VPS also works on ARM64: the upstream version
fixed by the kit (`self-hosted/v0.8.1`) and the images of its 11 services have manifests
`linux/arm64` in the currently validated ref. Pre-flight discovers and tests the entire list
again with each installation; does not assume that it will continue with 11 services. For Oracle
  Ampere A1, siga o [runbook ARM64](../docs/runbooks/oracle-arm64.md).
- **4 GB RAM recommended.** The image is pre-built, so the server does not compile anything and the
stack GOES UP with 2 GB — but operating it is another thing: there are 7 containers, and WAHA consumes
~150 MB per WhatsApp session plus ~300 MB of Node overhead. With 2 GB you can run
at the limit and will need swap. See `docs/runbooks/waha-hostgator.md`.
- Ports **80** and **443** open, and **22022** for SSH (`ufw allow 22,22022,80,443/tcp`).
- Docker + Docker Compose v2 — o `install.sh` instala o Docker sozinho se faltar (ver acima).

### VPS that already comes with its own proxy (Hostinger, Coolify, Dokploy…)

Some hosts deliver the VPS with a **Traefik** already occupying ports 80/443 — that's it
which gives automatic HTTPS to what the panel installs. The Caddy in the kit wants the same ports and does not
go up. The installer **detects this on its own** and writes `REVERSE_PROXY=traefik` to `.env`; the
From there, the kit's scripts include the override that turns off the Caddy and publishes the app via
Hosting Traefik. Running compose by hand in these installations, use the two files:

```bash
docker compose -f docker-compose.prod.yml -f docker-compose.traefik.yml up -d
```

Do not disconnect Traefik from hosting to free up ports — this breaks Traefik automations.
her panel. If your Traefik uses names other than `websecure`/`letsencrypt`, adjust
`TRAEFIK_ENTRYPOINT` and `TRAEFIK_CERTRESOLVER` in `.env`.

There is a case where the installer **asks instead of decides**: when Traefik gives
hosting runs on `--network host` (Hostinger does it this way), Docker does not show a port
published in any container, and then it is not possible to prove that it is the one that meets your
domain — could be nginx installed directly on the server. How to publish CRM behind
wrong proxy leaves the site offline without responding, the installer shows what it found and asks
confirmation. In `bash install.sh --yes` there is no one to ask: he stops and asks you
declare `REVERSE_PROXY=traefik` on `.env` — then the choice is yours and he follows without asking.

Behind the Coolify proxy (or another Traefik on its own Docker network): see [docs/saas/coolify.md](../docs/saas/coolify.md) — the database port (API_GW_HTTP_PORT) and the proxy network (TRAEFIK_NETWORK) are in charge.

## Kit scripts

| Script | Function |
|---|---|
| `install.sh` | Instala tudo (idempotente) |
| `update.sh` | Update to new version |
| `backup.sh` | Database backup + WhatsApp sessions |
| `restore.sh` | Restaura um backup |
| `reset-password.sh` | Resets a user's password |
| `reset-mfa.sh` | Remove MFA from a locked user |
| `healthcheck.sh` | Service diagnosis |
| `preflight-upgrade.sh` | Poll a numeric release of a new kit before using the old updater |

In ARM64, the installer and updater reject in advance a release whose four
CRM images or the effective WAHA do not have a native variant. On single-server,
they also probe Supabase's pinned images. Pre-flight does not test voice call,
WhatsApp delivery or data restoration: these journeys require real-world testing.

> ⚠️ **Restore a backup: `restore.sh` only restores to an EMPTY database.** The dump from
> `backup.sh` goes out with `--no-owner --no-privileges` and **without `--clean`**: he doesn't have `DROP` nor
> `TRUNCATE`, and the `CREATE TABLE` do not have `IF NOT EXISTS`. Before asking for confirmation, the
> `restore.sh` counts the tables of `public` and, if the database already has the system tables, **for
> with own message** — nothing is changed and `psql` is not even called. In other words: today he **doesn't**
> returns the backup over the installation that is in use (this is open in issue #2120).
>
> Before restoring, the kit checks the integrity of `.sql.gz` and `.tgz` snapshots
> presents that you will use (WhatsApp and, on the single-server, Storage). If any are corrupted
> or cut off, stop before changing databases or volumes. This conference does not guarantee that the
> writing will work: if the extraction fails later, the command exits with an error and reports that
> the database has already been restored. Check the destination before restarting; repeat the script no
> restores above the populated database. Missing snapshots remain optional.
>
> The way that works today is to restore in a new **project Supabase, where the installer
> hasn't run yet** (the installer creates the tables, and then restore refuses), and then point the
> installation for this project — exchanging `.env` the connection and keys from Supabase with those from
> new project. We measure the restore part on a newly created Supabase (`rc=0`, 110 tables); the
> exchange of `.env` was not measured. If you are not confident in making this change, or if your
> Supabase runs on the server itself (single-server, where there is no new project to create),
> **ask for help first**.
>
> `psql` runs **without** `-v ON_ERROR_STOP=1 --single-transaction`. Those flags caused the
> restore also fails on **empty database**: the dump brings the internal schemas (`auth`,
> `storage`, `realtime`, `vault`) and extensions like `pg_net`, which already exist in a Supabase
> new one — measured on fresh Supabase, plain Postgres 17 and a new database, all three returned `rc=3` and
> 0 tables; without them, in the first two, the same dump entered with `rc=0` and 110 tables. Without the
> single transaction there is no rollback: in case of fatal `psql` failure, check the database status first
> repeat. (Generating the dump with `--clean --if-exists` would change its format — the decision of
> mantenedor, issue #2120.)

## Publish another service on the same VPS (issue #2724)

A wiki, a landing page, an n8n on the same server where the CRM already runs: **don't edit `Caddyfile`**. The two files (the normal variant and `Caddyfile.single-server`) end with an extension point, and both composes mount the same local folder:

```yaml
- ./caddy-sites:/etc/caddy/sites:ro
```

The `import` path and the bind mount target are the same — and the `tests/unit/ponto-de-extensao-do-caddy.test.ts` ruler disapproves any of the two that changes alone, because if they diverge, Caddy continues validating and only warns in the log (then the file exists, the subdomain does not respond and no one explains).

How to do it:

1. Create `caddy-sites/<nome>.caddy` at the root of the clone (a new file — **don't** edit `caddy-sites/README.caddy`, which is versioned and changed stops the update):

   ```
   base.exemplo.com.br {
   	encode gzip
   	reverse_proxy wiki:80
   }
   ```

2. Upload the extra service in the `caddy-sites` network of the stack, for the name `wiki` to resolve within the Caddy container: `docker run --network <nome-do-projeto>_caddy-sites --memory 512m ...` (`docker network ls | grep caddy-sites` shows the network name). This network only exists between the Caddy and the extra services; **don't** use `_internal`, which is the internal CRM services. The `--memory` is not decoration: without a roof, the new service brings CRM down with it.

3. Check and reload the proxy, **without restarting it**:

   ```bash
   docker compose -f docker-compose.prod.yml exec caddy caddy validate --config /etc/caddy/Caddyfile
   docker compose -f docker-compose.prod.yml exec caddy caddy reload --config /etc/caddy/Caddyfile
   # single-server: acrescente -f docker-compose.single-server.yml
   ```

Do not use `restart caddy`: with a wrong file, the restarted Caddy will not go up, and the CRM will go down with it. `reload` rejects the wrong file, says the line and keeps what was already there.

The `caddy-sites/` folder is in `.gitignore` (only `README.caddy` is versioned, so the folder exists in the new clone and the `import` glob is never empty). Your files do not appear in `git status`, they do not appear in `git diff` and **they do not interfere with `update.sh`** — it switches versions with `git checkout <tag>` and does not touch this folder. Automatic HTTPS, certificate issuance and gzip come free, with the same `ACME_EMAIL` as CRM.

When updating, `update.sh` checks the proxy configuration (including this folder) **before** recreating it. If the conference rejects your file, the old proxy remains up, the CRM continues to respond and the update output shows the reason, citing `caddy-sites/`.

## Automations and webhooks

`install.sh` (and `update.sh`, with each update) already activates a cron that runs every minute and "pulls" the queue of pending events (`/api/v1/cron/event-log-drain`) — this is what makes an automation actually trigger on your server (e.g.: sending a message from WhatsApp when a request changes status). **Without this cron, the automations stay stuck in the queue and never run** — it's a requirement, not an extra.

Running `install.sh`/`update.sh` again does not duplicate the cron line (it itself replaces the old one). The first time that cron is activated in an installation that has already existed for a while, the script also clears pending events that are more than 7 days old (marking them as completed, without deleting history) — so the first drain does not trigger delayed effects from weeks ago.

To test it by hand, run it on your own VPS (use the `INTERNAL_SECRET` of your `.env`):

```bash
source .env && curl -s -H "Authorization: Bearer ${INTERNAL_SECRET}" "${NEXT_PUBLIC_APP_URL}/api/v1/cron/event-log-drain"
```

Expected response: `{"data":{"scanned":N,...}}` (N can be 0 if there are no events in the queue — the important thing is to receive this format, not an authentication or connection error).

## CA from Supabase and TLS verified (issue #829)

Anyone requiring TLS verification (`sslmode=verify-full`, Node with `rejectUnauthorized: true`) fails with
`SELF_SIGNED_CERT_IN_CHAIN` when connecting to Supabase's pooler: his chain is not in the trust
server default store. The fix is **never to turn off verification** — it's to declare the CA official
with ONE key at `.env`:

```bash
mkdir -p /root/certs
curl -fsSL -o /root/certs/prod-ca-2021.crt \
  https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt
```

```bash
# no .env do projeto
SUPABASE_SSL_ROOT_CERT=/root/certs/prod-ca-2021.crt
```

The value is the path **of this machine (host)**, outside the checkout. With the declared key and the file
existing, the kit delivers the same CA to the three consumers of the issue:

| consumer | how do you receive |
|---|---|
| runtime (`app`, `worker`, `scheduler`) | overlay `docker-compose.supabase-ca.yml` — volume `:ro` + `NODE_EXTRA_CA_CERTS`; the kit's `dc()` only adds the overlay with the AC ready |
| Postgres ephemeral clients (`docker run postgres:17-alpine psql`, `pg_dump`, baseline, backup/restore) | `pg_container()` mounts the file `:ro` and exports `PGSSLROOTCERT` |
| diagnosis | `healthcheck.sh` runs `select 1` with `sslmode=verify-full` + `sslrootcert` |

Check with the kit diagnostics:

```bash
bash hostgator-setup-kit/healthcheck.sh
# com a CA:  ✓ TLS do banco verificado (sslmode=verify-full com a CA de SUPABASE_SSL_ROOT_CERT)
# sem ela:   (opcional) SUPABASE_SSL_ROOT_CERT não declarada no .env — nada a verificar.
```

Idempotent (can run as many times as you want), without secrets in the log (the kit never prints the connection
string), and string and hostname checking are still on both ways. The installation that
does not declare the key continues with the behavior as before; healthcheck only shows one line
informative, and on single-server it says that the step does not apply.

An effect for those who **declare** the CA: in libpq, `PGSSLROOTCERT` pointing to a file that exists
makes `sslmode=require` behave like `verify-ca`. In the kit psql (installation, update,
backup), a connection string with `require` starts checking the string — and a wrong CA does these
commands fail closed. Without `sslmode` in the string, the libpq pattern (`prefer`) applies, which does not
checks certificate — and that doesn't change.

## Suporte

Common problems and how to solve them are in `CLAUDE.md` (section "When there is a problem").
