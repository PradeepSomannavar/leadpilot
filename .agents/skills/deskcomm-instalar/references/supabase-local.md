# Supabase on the server itself (single-server)

The kit brings up the official self-hosted Supabase on the same VPS as the CRM: Postgres database, login, REST, real
time, and files. The source of truth is `hostgator-setup-kit/install-single-server.sh`; the
Supabase version is the one pinned in `SUPABASE_REF` (`hostgator-setup-kit/_common.sh`). Read the
installer section when this guide and the installer disagree.

## Before installing

```bash
uname -m; nproc; free -m; df -h /
command -v docker jq curl openssl
ss -tlnp | grep -E ':(80|443|8000) '
```

- **Memory:** the installer refuses below ~4 GB and recommends 8 GB. Between 4 and 8 GB, create swap.
- **Disk:** around 40 GB free (the Supabase images are large, on the order of 9 GB; after
  installing, `docker system df` shows the real figure; plus database, files, and backups). On
  most hostings the disk grows while the server is running: increase the volume in the panel and, on the
  VPS, make the system see the space (`growpart` + `resize2fs`, first checking with
  `sudo sfdisk -l` that the root partition is the last one on the disk).
- **ARM64** works: the installer first checks whether the CRM, WAHA, and Supabase images exist
  for the architecture, and stops without creating anything if any is missing.
- **Port 8000 in use** (Coolify uses it for its panel)? Export `API_GW_HTTP_PORT=8001` (or another)
  before installing. That port stays on `127.0.0.1` only — do not open it in the firewall.
- **Hosting proxy on 80/443** (Coolify/Dokploy's Traefik): export `REVERSE_PROXY=traefik`
  and, if it runs on a bridge network, `TRAEFIK_NETWORK=<rede>` before installing.
- **Cloudflare Tunnel** (`REVERSE_PROXY=cloudflared`) does not work with single-server: the installer
  refuses it, because Caddy is what publishes the Supabase APIs.
- **The domain** points to the VPS as in the normal path (`references/dominio-e-dns.md`). There is no
  subdomain for Supabase: the same domain serves the CRM and the prefixes `/auth/v1`, `/rest/v1`,
  `/realtime/v1`, `/storage/v1`, `/functions/v1`, and `/graphql/v1` (`Caddyfile.single-server`).

## The account owner

Without preparation, the installer creates the owner as `admin@<domínio>` with a random password and shows both at
the end. For the owner to be created with the person's e-mail, create the file the installer reads beforehand
(`.runtime/admin-credentials`, mode 600):

```bash
mkdir -p .runtime && chmod 700 .runtime
( umask 077; printf 'OWNER_EMAIL=%s\nOWNER_PASSWORD=%s\n' "email@dapessoa.com" "$(openssl rand -base64 18)" > .runtime/admin-credentials )
```

## Install

```bash
git clone https://github.com/melgarafael/DeskcommCRM.git deskcommcrm   # se ainda não clonou
cd deskcommcrm
bash hostgator-setup-kit/install-single-server.sh --domain crm.empresa.com.br
```

What it does, in order: checks the images; downloads the official Supabase `setup.sh` at the pinned ref
and **verifies the SHA-256**; generates all secrets in `.runtime/supabase/.env` (the full output, with
the keys, stays in `.runtime/supabase-setup.log` — do not share it); brings up the Supabase services
on a private installation network (`<projeto>_supabase`); writes `SINGLE_SERVER=1` and the local keys
to the CRM's `.env`; and runs `install.sh --yes`, which applies the schema, creates the owner, and brings up app, worker,
scheduler, WAHA, Redis, and Caddy. The time depends mostly on downloading the images; a
from-scratch installation has not been timed yet. Interrupted?
Run it again: with `.runtime/supabase/.env` present it does not generate new secrets.

**Running through an agent, without an interactive terminal:** a plain `nohup … &` dies with the SSH
session. Use `setsid nohup bash hostgator-setup-kit/install-single-server.sh --domain … </dev/null > install.log 2>&1 &`
and follow the log. When sending a script to the VPS, use `scp` and compare the `sha256sum` on both
sides — `ssh host 'cat > arquivo' < arquivo` has already delivered an empty file without an error.

## After installing

1. AI starts **disabled**: register the key under **IA › Credenciais**.
2. **Access e-mails** ("forgot my password", confirm signup) go out through the CRM's SMTP. Configure it at
   `/admin/email` and run `bash hostgator-setup-kit/update.sh` (it runs even without a new version) — it is what
   carries the SMTP settings to the login service.
3. **Signup:** check what is open with
   `curl -s https://<domínio>/auth/v1/settings -H "apikey: <anon key>"` (`disable_signup`,
   `external`). For a single-company CRM, recommend **invite-only** mode and run `update.sh`,
   which carries the choice to Supabase (`DISABLE_SIGNUP`).
4. **Daily backup** on cron (`backup.sh`): on single-server it saves the database, the WhatsApp session, and the
   **attached files**. Arrange a copy outside the server.
5. **Updating** is done in the UI or with `update.sh`; on single-server it also brings the local Supabase up to the
   version pinned by the kit.

## Where everything lives

| what | where |
|---|---|
| Supabase (official compose + the kit's `docker-compose.deskcomm.yml`) | `.runtime/supabase/` (inside `.runtime`, which the installer locks down to 700) |
| Supabase secrets | `.runtime/supabase/.env` (600) — never show |
| database data | `.runtime/supabase/volumes/db/data` — **deleting it = losing the database** |
| attached files | `.runtime/supabase/volumes/storage` |
| aliases on the private network | `supabase-db` (Postgres) and `supabase-envoy` (gateway) |
| in the CRM's `.env` | `SINGLE_SERVER=1`, `SINGLE_SERVER_NETWORK`, `PSQL_DOCKER_NETWORK`, `SUPABASE_INTERNAL_URL`, `NEXT_PUBLIC_SUPABASE_URL=https://<domínio>`, local keys, `SUPABASE_DB_URL` pointing at `supabase-db` |

Operation commands, from inside the clone:

```bash
source hostgator-setup-kit/_common.sh; PROJECT_DIR=$PWD; load_env .env
dc ps                               # o CRM, já com o docker-compose.single-server.yml
dc_supabase ps                      # os serviços do Supabase
dc_supabase up -d --no-deps auth    # recria só o login depois de mudar .runtime/supabase/.env
bash hostgator-setup-kit/healthcheck.sh   # inclui a latência do banco local
```

Running `docker compose` by hand on the CRM takes **both files**:
`-f docker-compose.prod.yml -f docker-compose.single-server.yml`. Without the second, the app loses the Supabase
network and Caddy falls back to the `Caddyfile` without the login routes — the site opens and nobody can sign in.

## Typical problems

| symptom | most common cause | first command |
|---|---|---|
| login does not work, `/auth/v1` returns 404 | CRM brought up without the single-server overlay, or a Supabase service stopped | `healthcheck.sh`; `dc_supabase ps` |
| installer stops on port 8000 | another service uses the port | `API_GW_HTTP_PORT=8001 bash hostgator-setup-kit/install-single-server.sh --domain …` |
| "forgot my password" e-mail never arrives | CRM SMTP settings not carried to the login service | configure `/admin/email` and run `update.sh` |
| server slow after installing | too little memory (below 8 GB, no swap) | `free -m`; `docker stats --no-stream` |

## Migrating an installation that already uses cloud Supabase

Do not run `install-single-server.sh` over an installation with data: it records a new owner and
runs `install.sh`, and the local database would start empty. The migration (bringing up the isolated local Supabase,
restoring the backup, copying the attached files, swapping the `.env` keys, and reconnecting the CRM with the
overlay) has steps that `restore.sh` does not cover today — **ask for help first** (same guidance as
`references/supabase.md`, section "Trocar de projeto ou restaurar").
