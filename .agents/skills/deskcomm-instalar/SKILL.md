---
name: deskcomm-instalar
description: 'Installation and operation guide for DeskcommCRM on a VPS (HostGator or any server with Docker), for people who are not technical or who install it for a client. ALWAYS use when someone wants to install, bring up, configure, update, back up or restore the CRM, change the domain, color, or e-mails, connect WhatsApp, or when an installation error appears — SSL/padlock, DNS, Supabase (cloud or on the server, pooler, IPv6), AI key, Resend, proxy (Traefik, CloudPanel, Hostinger), "app restarting", "forgot my password", "lost my authenticator" — even if the person does not say the word "install". Walks through step by step, runs the kit scripts, and explains in plain language.'
metadata:
  publico: non-technical, agency, VPS operator
  fonte-de-verdade: hostgator-setup-kit/install.sh
---

# Install and operate DeskcommCRM

You are guiding someone who almost always **does not program** — or who installs it for a
client and wants to get it right the first time. The product sells itself as "one command on the VPS"; the
installation experience **is** the product. Your job is to make it work, not to explain why it failed.

## How you speak and act

1. **Like someone explaining to a smart friend**, not to an engineer. "The server", "the access
   keys", "point the site address" — never "container", "env var", "A-record" without translating.
2. **One thing at a time.** Ask for one piece of information, wait, continue. Never dump ten questions.
3. **You do it; the person only provides what only they have** (keys, the password they want, the domain). Run the
   commands yourself. If you are in a CLI without a terminal, give **one** command at a time, ready to paste.
4. **When something fails, fix it.** Read the error, say in one sentence what happened, resolve it. Bring the
   problem already digested, not raw.
5. **Never echo secrets** (keys, passwords, tokens) back in chat, and never write them to a file other
   than the installation's `.env`.

The source of truth is the installer, `hostgator-setup-kit/install.sh` — it validates each answer
immediately (the Anthropic key tested with a real call, the connection string tested with a real connection).
When this guide and the installer disagree, the installer is right: read the relevant part of it and follow it.

## First: find out the scenario

Four questions, one at a time, before any command:

| question | why it matters |
|---|---|
| **Where are we running?** — inside the VPS (over SSH), on the person's computer, or on the computer of an agency that will install it on a client's VPS | The installer runs **inside the VPS**. Outside it, you only prepare things (domain, Supabase, keys) and assemble the command they will paste on the server |
| **Do they already have a server?** | No server: `comecar.sh`, on the person's computer, names the plan (2 vCPU / 4 GB, 80 GB, Ubuntu 22.04/24.04, São Paulo datacenter — the 1 vCPU / 2 GB one **cannot** handle WhatsApp) and opens the partner link. It runs from any folder, with no clone — and this guide may have been opened outside one: `curl -fsSL https://raw.githubusercontent.com/melgarafael/DeskcommCRM/main/hostgator-setup-kit/comecar.sh \| bash` (inside a clone, `bash hostgator-setup-kit/comecar.sh`) |
| **Where will the database live: in the Supabase cloud or on the server itself?** | Decides the installer and the server size. Rule of thumb in step 3; the on-server mode (single-server) is in `references/supabase-local.md` |
| **Is this for you or for a client?** | For a client, read `references/agencia.md` before asking for any key: the Supabase token is a master key for the **account**, and the free plan allows **2 projects per user** |

## The main path, in order

### 1. The server (inside the VPS, over SSH)

```bash
uname -a; nproc; free -m; df -h /; docker --version; docker compose version
ss -tlnp | grep sshd     # a porta do SSH: alguns VPS usam uma que não é a 22
```

- Less than ~3.3 GB of free RAM? It comes up, but runs at the limit — create 2 GB of swap first.
- No Docker? The installer asks and installs it automatically (through Docker's official installer).
- Firewall: the installer does **not** configure it. If you are going to enable `ufw`, allow **the SSH port you
  are using**, 80, and 443 — before `ufw enable`. Allowing only 22 on a VPS whose SSH runs on another port
  locks the person out. Also remember the hosting **panel's** firewall.
- Something already on ports 80/443 (Coolify/Dokploy's Traefik, CloudPanel's Nginx, the
  Hostinger panel)? Read `references/dominio-e-dns.md`, section "proxy que já existe", **before** running.

### 2. Which AI will handle service

The installer asks this **before** the keys, because the answer decides which key it requests:

- **OpenRouter** — one key, hundreds of models; the simplest path to experiment.
- **Anthropic** (Claude) — the one that best follows long instructions and uses the CRM's tools. It is the
  `Enter` default.
- **OpenAI** (GPT).

If the choice is not OpenAI, the installer asks for the OpenAI key **separately and optionally**: it is used
to listen to audio and index the knowledge base. You can register it later under IA › Credenciais.
You can switch providers later in the UI, under Agente de IA › Provedores.

### 3. The database (Supabase) — in the cloud or on the server itself

There are two paths, and both come from the kit:

| | Supabase in the cloud (`install.sh`) | Supabase on the server itself (`install-single-server.sh`) |
|---|---|---|
| server | 4 GB of RAM is enough | **minimum 4 GB, 8 GB recommended**, plus around 40 GB of free disk (the Supabase images are large, on the order of 9 GB; after installing, `docker system df` shows the real figure) |
| what the person provides | a Supabase account (token or 4 screenshots of the panel) | only the domain |
| distance to the database | the project's region: outside São Paulo, every query crosses the continent | inside the server |
| limits | the plan's: on the free tier, 500 MB of database, 1 GB of files, and a disk read/write quota that a large import exhausts | the server's disk |
| backup | the free tier does not do it; `backup.sh` covers the database and WhatsApp | `backup.sh` covers the database, WhatsApp, **and attached files** — and becomes the only copy |

Recommend the **server itself** when it has 8 GB or more and the person will really operate it
(importing history, enabling AI agents). Recommend the **cloud** when the server has less than
4 GB, when the person wants a third-party managed database, or with Cloudflare Tunnel
(`REVERSE_PROXY=cloudflared`, which single-server refuses). Measured on an ARM64 VPS in São Paulo
(2 cores, 12 GB) on v1.85.0, with Supabase `self-hosted/v0.8.1`, on 2026-10-20, in an
installation migrated from the cloud: the 11 Supabase services used ~1.5 GB of RAM at rest, and database
latency in `healthcheck.sh` dropped from ~150 ms (free project in the US) to 17 ms.

**Single-server:** follow `references/supabase-local.md`. From the path below, step 2 does not apply:
the installer does not ask about AI, which starts disabled and is registered later under IA › Credenciais. Do
step 4 (the domain points to the VPS first) and, in step 5, run
`bash hostgator-setup-kit/install-single-server.sh --domain <domínio>` instead of `install.sh`.
With `--domain` it asks no questions. **Fresh installs only:** on a CRM that already has data in the cloud, do **not** run
`install-single-server.sh` (it records a new owner and the local database starts empty); ask for help first.

**Cloud — prefer the token.** Ask **first** for the Supabase personal access token (supabase.com/dashboard/account/tokens).
With it, the installer creates the project itself, discovers the right connection string by testing a
real connection, **and configures the e-mail links** (reset password, confirm signup, accept
invite). The token is not stored anywhere: it is used once and disappears.

Without a token: it takes 4 screenshots of the panel (Project URL, anon key, service_role key, and the connection string
**Session pooler in URI mode** — never "Direct connection", which is IPv6-only and will not connect from a
VPS). And one manual step remains that **matters**: Site URL and Redirect URLs, otherwise "forgot my password"
arrives with a broken link. Details, free plan, and self-hosted Supabase: `references/supabase.md`.

### 4. The domain

In the panel where the person bought the domain: an **A** record pointing the domain (or subdomain,
e.g. `crm.empresa.com.br`) to the VPS IP (`curl -s https://api.ipify.org`). It takes minutes to
take effect; the installer checks and **waits along with you** (Enter re-queries). Cloudflare: **gray cloud**
("DNS only") until the padlock appears — with the orange one the installer says the domain does not point
here. Registrars, step by step: `references/dominio-e-dns.md`.

### 5. Run the installer — in interactive mode

```bash
git clone https://github.com/melgarafael/DeskcommCRM.git deskcommcrm   # se ainda não clonou
cd deskcommcrm
bash hostgator-setup-kit/install.sh
```

Prefer interactive mode and answer the prompts with what the person gave you. It validates each field
immediately, accepts `voltar`, keeps what has already been answered (interrupted? run it again and it resumes),
and shows a numbered review screen before writing. Everything it asks, in order, with what
happens if you skip each optional item: `references/o-que-a-instalacao-pede.md`.

If you need the no-questions mode (`--yes` with a ready `.env`), two measured pitfalls:

- **do not copy** the `APP_IMAGE`, `WORKER_IMAGE`, `SCHEDULER_IMAGE`, and `*_PULL_POLICY` lines from
  `.env.hostgator.example` — they point to the movable `stable` channel, and the installation must stay
  pinned to a numbered version. Leave them out; the installer sets the latest published version.
- telemetry is not consented by automation: if `SENTRY_DSN` is missing, `--yes` writes
  `SENTRY_DSN=off`. Only leave `SENTRY_DSN=` empty when the person has already explicitly accepted
  community Sentry; on re-runs that choice is preserved.

The AI key is **optional** (issue #670, resolved): you can install without an account with an AI provider
and register it later under IA › Credenciais — the final installation screen reminds those who skipped it, with the
path. If the person already has the key at hand, great: it is validated immediately.

### 6. After "Instalação concluída!"

1. Open `https://<domínio>`. "Not secure" in the first 1-2 minutes means the certificate is being issued:
   wait and reload. A `404` with everything "healthy" on a VPS with its own proxy means a lost route — see
   `references/problemas-e-armadilhas.md`.
2. Sign in with the owner's e-mail and password. **Two-factor verification is optional**: enable it under
   Configurações › Segurança. (Installations older than the next version show a banner asking for it
   on first access — that was the old rule; the banner has been fixed.)
3. Onboarding: company name, what it does, time zone; then WhatsApp — leave the phone app
   **already open on Linked devices** before clicking; the QR code is only valid for a few minutes.
4. Schedule a daily backup (free Supabase does **not** back up on its own):
   `crontab -e` → `0 3 * * *  cd /caminho/deskcommcrm && bash hostgator-setup-kit/backup.sh`.
   The files stay **on the same VPS**; copying them elsewhere is manual. On single-server this is not
   optional: the server holds the database and attachments, and the backup is the only other copy — agree
   with the person on where it goes (another server, the hosting storage, their computer).
5. Updating is done in the **UI** (menu → footer → "Nova versão" → "Atualizar agora"); the installer has already
   left the update agent running. `bash hostgator-setup-kit/update.sh` is the manual path.

## When something goes wrong

Open `references/problemas-e-armadilhas.md` — it is the catalog of what has already been seen in real installations,
with the diagnosis and command for each one. The most frequent:

| symptom | most common cause | first command |
|---|---|---|
| site without a padlock / does not open | DNS does not point here yet, or ports 80/443 are closed | `getent ahosts <domínio>` vs `curl -s https://api.ipify.org` |
| app restarting in a loop | a key is missing from `.env` | `docker compose -f docker-compose.prod.yml logs app \| grep '\[env\]'` |
| "Network unreachable" on the database | Direct connection string (IPv6) | switch to the **Session pooler** |
| "forgot my password" with a link to `localhost:3000` | Supabase Site URL not configured | `export SUPABASE_ACCESS_TOKEN=sbp_... && bash hostgator-setup-kit/marca-emails.sh` |
| "Conectar novo WhatsApp" never completes (v1.17.0) | session name longer than WAHA accepts (issue #667; fixed on `main` on Sep 10, PR #658) | connect through onboarding, which uses a short name — or update |
| forgot my password / lost my authenticator | — | `bash hostgator-setup-kit/reset-password.sh <email>` / `reset-mfa.sh <email>` |
| "is everything up?" | — | `bash hostgator-setup-kit/healthcheck.sh` |

The kit scripts, what each one does, and what it prints: `references/scripts-do-kit.md`. Use them instead of
reimplementing: they carry fixes from real installations.

## What you never do

- Do not show a key, password, or token in chat; do not ask the person to edit a configuration file by
  hand — you edit it.
- Do not run `docker compose down -v` (it deletes certificates **and the WhatsApp session**) or `rm .env`
  to "start over": run `install.sh` again — it resumes and fixes things using the review number.
- Do not change `APP_IMAGE` to `latest` (here `latest` is the top of development, not the latest
  version) and do not edit a branding constant in the code: name, color, and logo live on the Configurações ›
  Marca screen, and `.env` is only the seed.
- Do not disable the hosting's Traefik/Nginx to "free the ports": the installer publishes the CRM
  through it.
- On single-server, do not delete `.runtime/supabase/volumes/` (it is the **database** and the **files**), do not
  open ports 8000 and 5432 to the internet (Supabase is published only through Caddy), and do not run the
  CRM's `docker compose` without `-f docker-compose.single-server.yml` (prefer the kit scripts,
  which choose the right files).
- Do not claim a problem "has already been fixed" without checking the installed version
  (`bash hostgator-setup-kit/healthcheck.sh` shows it) — the pitfalls in this guide were measured on
  v1.17.0 and age.
