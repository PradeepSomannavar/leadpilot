# Supabase — the database

The CRM stores everything in a Supabase project (managed Postgres). The **free** plan is enough to
get started; the installer needs four things from it — or one token that handles all four.

**The project's region should be the one closest to the VPS where the CRM runs**, not the one closest to the customer:
every screen, every message, and every agent turn makes several database queries, and the distance
between app and database adds up on every round trip. VPS in Brazil → São Paulo; in the US or Europe →
`us-east-1`, `eu-central-1`. **The region cannot be changed after the project is created**: changing it requires
creating another one and migrating the data.

## Path 1 (recommended): the access token

1. The person creates the account at supabase.com (GitHub or e-mail login).
2. At supabase.com/dashboard/account/tokens → *Generate new token* → give it a name → copy it.
3. On the VPS: `export SUPABASE_ACCESS_TOKEN=sbp_...` and `bash hostgator-setup-kit/install.sh`.

The installer creates the project in the region **closest to the VPS** — `sa-east-1` (São Paulo) is the default,
and `SUPABASE_REGION=us-east-1` selects another; it waits for the database to become healthy (a new
project is not ready immediately), fetches the keys, **discovers the connection string by testing a real
connection**, and configures Site URL and Redirect URLs — which makes "forgot my password", signup
confirmation, and invite acceptance arrive with the right link.

The token **is a master key for the account** (it creates and deletes projects). It is not stored anywhere
— it is read from the environment and disappears with the process. When installing for a client, use the **client's**
token (see `agencia.md`).

## Path 2: create the project by hand and copy four fields

1. supabase.com → *New project* → name, database password (**save it**), region **closest to the VPS**
   (see above: VPS in Brazil → `sa-east-1`; in the US or Europe → `us-east-1`, `eu-central-1`).
2. *Settings › API*: **Project URL**, **anon key**, **service_role key** (secret — never in chat).
3. *Settings › Database › Connection string*: choose **Session pooler**, **URI** mode, and replace
   `[YOUR-PASSWORD]` with the password from step 1.

⚠️ **Always the Session pooler.** "Direct connection" (host `db.<ref>.supabase.co`) is IPv6-only and
does not connect from an IPv4 VPS — the installer recognizes it and refuses. The pooler has host
`aws-N-<região>.pooler.supabase.com` and user `postgres.<ref>`.

4. After installing, **one manual step remains that matters**: *Authentication › URL Configuration*
   → `Site URL = https://SEU_DOMÍNIO`, `Redirect URLs = https://SEU_DOMÍNIO/auth/confirm`. Without it
   the access e-mails go out with a link to `localhost:3000` (issues #431/#426). The installer
   prints this pending item at the end; `hostgator-setup-kit/brand-emails.sh` fixes it later, with the token.

## What the free plan limits (and how to explain it)

- **2 projects per user**, counting every organization where they are owner/admin — an agency
  cannot host several clients in a single account.
- **1 GB** of storage shared between WhatsApp media and knowledge-base files; **500 MB** of database.
  The CRM prunes the audit log and queue with configurable retention, but media accumulates — the paid
  plan is the way out when it overflows.
- **No automatic backup.** `bash hostgator-setup-kit/backup.sh` on a daily cron (see the guide).
- A free project idle for a long time can be **paused** by Supabase; a CRM in use does not stop.
- Network egress quota: the CRM worker is frugal by default; a spike comes from media, not from
  queries.
- **Disk read and write** quota (Disk IO): the free-plan machine is the smallest, and a large
  import (WhatsApp history, thousands of contacts) can exhaust the quota. The panel
  warns "Your project is about to deplete its Disk IO Budget"; once exhausted, the database becomes slow enough
  for the worker to log `ECHECKOUTTIMEOUT` and `Query read timeout`, and the CRM stops responding. The quota
  refills with low usage — stopping the worker and scheduler speeds that up. Real usage calls for a bigger machine
  (paid plan) or single-server (`supabase-local.md`).

## Self-hosted Supabase (installed by the person, with Docker)

The kit already installs Supabase on the same server as the CRM, without the person assembling anything: it is
single-server mode, in `supabase-local.md`. What follows applies to a Supabase the person installed on
their own, outside the kit.

It works: the CRM only needs the API URL, the two keys, and a connection string that accepts
connections from the VPS. Point `SUPABASE_DB_URL` at the pooler or at your stack's Postgres; the installer
**really tests the connection** and fails immediately if it cannot reach it. Access e-mails depend on
your stack's GoTrue (SMTP configured there); `marca-emails.sh` uses the Supabase Management API and
does **not** apply to a self-hosted stack — configure Site URL and templates in your installation.

## Switching projects or restoring

`restore.sh` only restores into an **empty** database: on a database that already has the system tables it stops
first, without changing anything (#2120). That is why it does **not** put a backup on top of the installation in use,
and the order is **not** install and then restore — the installer applies the schema, and then restore refuses.

Restoring a backup into another project: create the new Supabase project, do **not** run the installer on it,
replace the Supabase connection and keys in `.env` with those of the new project, run
`bash hostgator-setup-kit/restore.sh backups/db-<data>.sql.gz`, and restart the app. Restoring into a
freshly created Supabase was measured (`rc=0`, 110 tables); swapping the `.env` was not. If in doubt, or
on a Supabase running on the server itself (single-server), ask for help first.
WhatsApp is paired again by QR code if the WAHA volume was not restored.
