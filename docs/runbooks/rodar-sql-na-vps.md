# Run SQL on installation — the folder, connection string and `psql` that the VPS doesn't have

The database runbooks ([`supabase-compute-insuficiente-free.md`](./supabase-compute-insuficiente-free.md),
[`custo-e-cota-do-supabase.md`](./custo-e-cota-do-supabase.md),
[`postgrest-replay-do-gateway.md`](./postgrest-replay-do-gateway.md)) pedem
queries to `pg_stat_activity`, `pg_settings` and `pg_stat_statements`. This guide is
the step before any of them: **from which folder** to run, **with which client**
and **where to get the connection string**.

## Why copy-and-paste doesn't work the first time

- **`docker compose` only finds the file within the installation folder.**
`-f docker-compose.prod.yml` is **relative** path: run at `/root`, returns
`no such file or directory` even though the file exists in the folder where the
cloned installer (`/root/deskcommcrm` to default path).
- **The VPS installed by the kit does not have `psql`.** The kit does not install a
Postgres on the host — an ephemeral container (`pg_container` applies the schema,
at `hostgator-setup-kit/_common.sh`). Therefore the command responds
  `psql: command not found`.
- **`$SUPABASE_DB_URL` is not in your shell.** It exists in `.env` of
installation, and the SSH shell does not read this file itself.

## Step 1 — enter the installation folder

The criteria below is the same as the `achar_projeto` of
`hostgator-setup-kit/diagnostico.sh` uses when the installation is not in one of the
default paths:

```bash
P="$(find /root /opt /home /var/www -maxdepth 4 -name docker-compose.prod.yml 2>/dev/null | head -1)"
if [ -n "$P" ]; then cd "$(dirname "$P")" && pwd; else echo "instalação não encontrada"; fi
```

The line prints the folder you stayed in. If it prints `instalação não
encontrada`, it is not in those locations: run `bash hostgator-setup-kit/diagnostico.sh`
from within the clone, which also searches the standard paths and says what it found.

**All runbook commands run from this folder:** it is the one with `.env` and
`docker-compose.prod.yml`.

## Step 2 — the `psql` of the kit, in a function

```bash
psql_vps() { bash -c 'source hostgator-setup-kit/_common.sh && load_env .env && psql_run "$@"' _ "$@"; }
psql_vps -c 'select 1'
```

`select 1` responding `1` is proof that both steps are right. The function
lasts until you exit SSH; in a new session, repeat both steps. From then on,
`psql_vps` accepts what `psql` accepts (`-c "…"`, `-Atc "…"`).

Why not assemble the command by hand: the function only calls what the kit already uses for
apply the schema and back it up, and each piece solves a real stumbling block.

- **`load_env`** reads `.env` the right way. A `grep | cut` returns the password
adulterated when it has `$`, quotation marks, backslash or backtick, because the
installer writes the escaped value, and `psql` refuses authentication.
- **`psql_run`** runs `postgres:17-alpine` on the correct network: `PSQL_DOCKER_NETWORK`
that the single-server installer writes to `.env` or, without it, the
`SUPABASE_DOCKER_NETWORK` of one's own Supabase. In the cloud, you don’t need a network
none. If `.env` declares `SUPABASE_SSL_ROOT_CERT`, it mounts the CA.
- **The account** is for kit maintenance: `SUPABASE_DB_ADMIN_URL` when it exists,
else `SUPABASE_DB_URL`.
- **The `bash -c`** exists because the `_common.sh` connects `set -e`. Loaded directly into
your shell, the first command that failed would bring down the SSH session.

The connection string does not enter the shell history nor is it exported there. She
It's a secret: don't paste the output of `env` or `.env` into chat, issue or print.

## No client at all: the SQL Dashboard Editor

The same queries run in the panel, without `psql` and without SSH:

- **Supabase in the cloud:** open the project in the panel → **SQL Editor** → **New
query** and paste just the SQL (without `psql "…" -c`, without the quotation marks surrounding the
consultation).
- **Supabase own (single-server):** the Studio from the kit, on the same VPS.

The output is the same; what changes is where it appears.

## If you have `psql` on the machine

`psql "<connection string>" -c '…'` is still valid — on your computer, or in a
VPS that already had the client installed, the container is unnecessary. What not
there is `psql` **on the VPS installed by the kit**.
