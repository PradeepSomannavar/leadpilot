# The kit scripts — what each one does, when to use it, and what it prints

All of them live in `hostgator-setup-kit/` and run **from inside the VPS**, from the clone folder
(`cd deskcommcrm`). Use them instead of reimplementing: each one carries fixes from real installations.

| script | when the person says | what it does | how to read the output |
|---|---|---|---|
| `install.sh` | "install it", "change the settings", "I entered something wrong" | installs from scratch **or** re-runs over what exists (idempotent): resumes answers, fixes by review number, re-applies the schema, brings everything up | ends with "Instalação concluída!" plus the pending e-mail item (if no token). `--yes` = no questions, requires a filled `.env` — the AI key may be empty |
| `healthcheck.sh` | "is everything up?", "did the site go down?" | lists the containers, calls `/api/v1/health` **from inside** the app container, checks the agent cron and its log | `✓ app saudável (status geral: healthy)` **only** with the OVERALL status `healthy`; `degraded` comes out in yellow and `unhealthy` in red (the JSON above says which check failed). Exits **0 only** when healthy: use it as an alarm for cron/monitoring |
| `diagnostico.sh` | "the agent stopped improving", "the version is drifting", "I updated and nothing changed" | **read-only** (no writing, pulling, or restarting): says whether the installation was affected by the worker that was never updated. Runs even standalone: `curl -fsSL https://raw.githubusercontent.com/melgarafael/DeskcommCRM/main/hostgator-setup-kit/diagnostico.sh \| bash` | exit code 1 = affected; explains the fix |
| `update.sh` | "update it", "is there a new version?" | checks whether there is a new version (otherwise exits immediately), **backs up first**, pulls the code, re-applies `baseline.sql` (idempotent and self-healing; many "already exists" messages are expected), pulls the images for the tag, checks health | code 3 = refused and **nothing was touched** (e.g. no internet to confirm which is newer, or the requested version is older). `--force` deliberately goes back in time, and on the SAME version redoes the whole update — it is the way out the script itself shows when the database does not finish cleanly; `--to <tag>` pins a version; `--skip-backup` not recommended. A contention or connection error on the database is retried automatically, up to 3 passes (from the update after the one that installs this fix); a database that does not finish cleanly is explained at the END of the output, with what to do because of it |
| `backup.sh` | "back it up", "before touching anything" | database dump through the schema connection (the app uses a smaller role and the dump would come out partial) + snapshot of the WhatsApp volume; keeps 14 | `backups/db-<data>.sql.gz` and `backups/waha-<data>.tgz` **on the VPS itself** |
| `restore.sh <arquivo>` | "restore the backup" | restores the dump **only into an empty database** (on a database with the system tables, it stops without changing anything); asks you to type `RESTAURAR` | restores **only the database**: if the WhatsApp volume was lost, pair again by QR code (or restore the `.tgz` by hand) |
| `reset-password.sh <email>` | "forgot my password", "I locked myself out" | resets the password through the Supabase admin API | asks for the new password in the terminal, without echoing it |
| `reset-mfa.sh <email>` | "I lost the authenticator phone" | deletes the user's two-factor verification factors | on the next login the person signs in with the password alone (verification is optional; the script's comment still says "forced to admin" — old rule) |
| `marca-emails.sh` | "the e-mails are in English", "the password reset link comes broken" | uploads the access e-mails (create account, reset password) with the branding and, in the cloud, configures Site URL / Redirect URLs | depends on the topology. Supabase in the cloud (`*.supabase.co`): needs `export SUPABASE_ACCESS_TOKEN=sbp_...` in the environment; without a token it instructs and exits with 0. Single-server (`SINGLE_SERVER=1`): does not ask for a token — checks the templates in the VPS's GoTrue (`✓`) or tells you to run `update.sh`. Self-hosted Supabase outside the kit: does not ask for a token — teaches the `GOTRUE_MAILER_TEMPLATES_*` env vars. `--render-em /tmp/x` only renders |
| `supabase-provision.sh "Nome" [região]` | "create the database for me" | creates the Supabase project through the Management API, waits for it to become healthy, discovers the pooler by testing a connection | prints the 4 `CHAVE='valor'` lines for `.env`; the installer calls it itself when there is a token and empty credentials |
| `comecar.sh` | "I don't have a server yet", "which plan should I buy?" | runs **on the person's computer**: names the plan, opens the partner link, returns the installation command. Runs from any folder, with no clone: `curl -fsSL https://raw.githubusercontent.com/melgarafael/DeskcommCRM/main/hostgator-setup-kit/comecar.sh \| bash` | installs nothing |
| `agent.sh` | (nobody calls it by hand) | the in-UI update agent; runs on cron every 5 minutes | errors go to `.update-agent.log` in the clone folder |

## Compose: both files when there is a hosting proxy

On a VPS with its own Traefik/Nginx (`REVERSE_PROXY=traefik` in `.env`), **every** `up -d` takes
both files — otherwise the container comes up without the routing labels and the entire domain returns
404 with everything "healthy":

```bash
docker compose -f docker-compose.prod.yml -f docker-compose.traefik.yml --env-file .env up -d app
```

Behind NAT (`REVERSE_PROXY=cloudflared`), the override is
`docker-compose.cloudflared.yml` — it disables Caddy and starts `cloudflared`, which publishes
through `app:3000`:

```bash
docker compose -f docker-compose.prod.yml -f docker-compose.cloudflared.yml --env-file .env up -d
```

The kit's `dc()`/`dc_files()` already choose the right overlay based on `REVERSE_PROXY`, so the
scripts (`install.sh`, `update.sh`, `healthcheck.sh`) do this themselves.

## Validating a value without installing

The installer exposes its validators as a library — useful for checking a connection string or
a key before writing it:

```bash
INSTALL_SH_LIB=1 . hostgator-setup-kit/install.sh
v_db_url 'postgresql://postgres.xxx:senha@aws-1-sa-east-1.pooler.supabase.com:5432/postgres' && echo ok
```
