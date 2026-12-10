# Contributor Handbook — DeskcommCRM

> **From scratch to your first Pull Request**, step by step, without assuming that you have already programmed.
> It is used for two readings: **you**, who follows the chapters in order, and **your AI assistant**
> (Claude Code, Codex, Cursor, OpenCode, Antigravity), which can read this entire file as
> contexto and follow the steps with you. Chapter 12 brings texts ready to paste into AI.

**How long it takes:** 1-2 hours the first time (most of it is downloading). After that,
opening the environment to work takes 2 minutes.

**How much does it cost:** nothing. Everything runs on your computer. No credit card required.

**A rule first of all:** if any command in this booklet differs from what the repository does
true, **worth the repository**. This booklet points out, in each chapter, the file that is the source.
We prefer to teach the *command that measures* to writing a number that gets old.

---

## Summary

0. [The map: what will you ride](#0-o-mapa-o-que-você-vai-montar)
1. [What to download and install](#1-o-que-baixar-e-instalar)
2. [Get the code](#2-pegar-o-código)
3. [Upload local database](#3-subir-o-banco-de-dados-local)
4. [Configure the environment (`.env.local`)](#4-configurar-o-ambiente-envlocal)
5. [Create owner and open system](#5-criar-o-dono-e-abrir-o-sistema)
6. [Optional parts: WhatsApp, AI, routines, email](#6-peças-opcionais-whatsapp-ia-rotinas-e-e-mail)
7. [Everyday life: on, off, update](#7-o-dia-a-dia-ligar-desligar-atualizar)
8. [Develop a feature without rework](#8-desenvolver-uma-feature-sem-retrabalho)
9. [Test: the check ladder](#9-testar-a-escada-de-verificações)
10. [Test on screen with Playwright](#10-testar-pela-tela-com-playwright)
11. [Abrir o Pull Request](#11-abrir-o-pull-request)
12. [Contribute with the help of an AI](#12-contribuir-com-a-ajuda-de-uma-ia)
13. [Was it wrong? Common problems](#13-deu-errado-problemas-comuns)
14. [Glossary](#14-glossário)

---

## 0. The map: what you will assemble

DeskcommCRM is a CRM with AI agents that serve WhatsApp. To change the code, you
will mount a small and complete copy of the system on your computer:

```
   Seu navegador  ──►  App Next.js (pnpm dev)  ──►  Supabase local (Docker)
   localhost:3000      o código que você edita       banco Postgres + login + arquivos
                              │
                              └─► opcionais: WhatsApp (WAHA), Redis, provedor de IA
```

- **App Next.js** — the screen and the API. It runs directly on your computer and recharges itself when
you save a file.
- **Supabase local** — the database, login, and file storage. Wheel inside the
Docker, which is a program that plugs "dummy computers" (containers) into yours.
- **Optional** — WhatsApp, Redis and IA are only necessary if your change affects them. For the
most screens and rules, the system goes up without them.

### Dois caminhos — escolha o seu

| Do you want… | Path | Where |
|---|---|---|
| **Develop** (edit code, test, open PR) — on Mac, Linux or Windows | This booklet | Chapters 1 to 11 |
| **Just see the system running** on an Ubuntu machine (or VM), without editing code | The local installer | `./ubuntu-local-installer.sh` — see [`SETUP.md`](SETUP.md), section "Local installation on Ubuntu/VM" |
| **Really use CRM** on a VPS | The VPS Installer | [`README.md`](../README.md), "Install on your VPS" section |

> The Ubuntu installer runs the app **inside** Docker in production mode: great to look at, bad to
> develop (each change requires rebuilding the image). It also uses `apt-get` and `hostname -I`,
> which only exist on Linux. That's why this booklet follows the developer's path, which works
> on all three systems.

---

## 1. What to download and install

### Windows: start with WSL

Project scripts are written for the Linux terminal (`bash`). On Windows, install the
**WSL 2 with Ubuntu** and do **everything** from this booklet inside it:

1. Open PowerShell as administrator and run `wsl --install -d Ubuntu`.
2. Restart the computer, open the "Ubuntu" app and create your user.
3. Install **Docker Desktop** for Windows and, in its settings, turn on
   *Resources › WSL integration* for the Ubuntu distribution.
4. From now on, follow the instructions marked **Linux** — inside the Ubuntu terminal.

Store the code **inside** Linux (e.g. `~/code/DeskcommCRM`), not on `/mnt/c/...`: the disk of the
Windows seen by WSL is often slower and breaks automatic reloading.

### The tool list

| Tool | For what | Mac | Linux/WSL |
|---|---|---|---|
| **Git** | Download the code and register changes | `xcode-select --install` | `sudo apt install -y git` |
| **Node.js 22** | Run the app and scripts | via `nvm` (below) | via `nvm` (below) |
| **pnpm 9.15.9** | Install project dependencies | `corepack` (below) | `corepack` (below) |
| **Docker** | Run the bank and services | [Docker Desktop](https://www.docker.com/products/docker-desktop/) | Docker Desktop (WSL) or `curl -fsSL https://get.docker.com \| sudo sh` |
| **Supabase CLI** | Connect local bank | `brew install supabase/tap/supabase` | [official instructions](https://supabase.com/docs/guides/local-development/cli/getting-started) |
| **psql** | Apply the database schema | `brew install libpq && brew link --force libpq` | `sudo apt install -y postgresql-client` |
| **GitHub CLI** (`gh`) | Fork, PR and follow the CI through the terminal | `brew install gh` | [official instructions](https://github.com/cli/cli#installation) |
| **Editor + AI Assistant** | Write the code | VS Code, Cursor, or Claude Code in the terminal | ditto |

On Mac, if you don't have Homebrew (`brew`), install it on <https://brew.sh> first.

**Node 22 with `nvm`** (the project file `.nvmrc` says the version):

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
# feche e abra o terminal
nvm install 22
```

**pnpm in the exact version of the project** (the `packageManager` field of `package.json` says which one):

```bash
corepack enable
corepack prepare pnpm@9.15.9 --activate
```

### Check everything at once

Paste it into the terminal. Each line must respond with a version; none can say
`command not found`:

```bash
git --version; node -v; pnpm -v; docker --version; docker ps >/dev/null && echo "docker OK"
supabase --version; psql --version; gh --version | head -1; openssl version
```

What to expect: `node -v` starts with `v22`; `pnpm -v` is `9.15.9`; `docker OK` appears (if not
appears, Docker Desktop is not open). `openssl` already comes on Mac and Linux.

> **Computer memory.** The local bank alone takes up close to 2 GB of RAM. With the app, the browser
> and the editor, count on **8 GB at least** and 16 GB to run the screen tests comfortably.

---

## 2. Get the code

### 2.1 Fork and clone

The code lives at <https://github.com/melgarafael/DeskcommCRM>. You don't write directly into it: you create
a **copy of yourself** (the *fork*), work on it and propose the changes back (the *Pull Request*).

```bash
gh auth login                                  # entra na sua conta do GitHub (uma vez só)
gh repo fork melgarafael/DeskcommCRM --clone   # cria o fork E baixa para o computador
cd DeskcommCRM
git remote -v                                  # origin = o seu fork; upstream = o projeto
```

Without `gh`: click **Fork** on the GitHub website, then
`git clone https://github.com/<seu-usuario>/DeskcommCRM.git` and
`git remote add upstream https://github.com/melgarafael/DeskcommCRM.git`.

### 2.2 Sign your commits with your name

Without this, your work will not appear on your GitHub profile:

```bash
git config --global user.name  "Seu Nome"
git config --global user.email "o-email-da-sua-conta@github.com"
```

### 2.3 Install outbuildings and set up guards

```bash
pnpm install
bash .agents/skills/deskcomm-contribute/scripts/install-hooks.sh
```

The second command installs three git guards that prevent the most expensive mistakes: commit
change in the bank without the three mandatory files, direct push to `main` and commit signed as
`root`. They warn and block only what is irreversible.

### 2.4 Never work at `main` — create a branch

Each change is born in a new **branch** (branch), from `main` **of the project** (not its fork):

```bash
git fetch upstream
git switch -c fix/o-que-voce-conserta upstream/main
```

Branch names: `feat/...` for feature, `fix/...` for fix, `docs/...` for
documentation, `chore/...` for maintenance.

> **Why not `main` the fork?** If you also use your fork for your own installation,
> his `main` carries your brand and your settings — and an open PR from there would propose everything
> this applies to the entire product, without generating any conflict. It already happened (PR #465).

---

## 3. Upload the local database

Source: the same script that CI uses, in
[`receita-e2e-local.md`](../.agents/skills/deskcomm-contribute/references/local-e2e-recipe.md).

### 3.1 Why not "run migrations"

The `supabase/migrations/` folder is the bank's **history** of changes. She doesn't climb alone
empty bank (some old parts depended on Supabase in the cloud). The complete and current scheme lives
in a single file, **`supabase/baseline.sql`** — the same one that the installer applies to each VPS
customer. That's why the recipe below connects Supabase **without** migrations and applies the baseline.

### 3.2 The recipe (with Docker open, in the project folder)

```bash
# 1. liga o Supabase sem a pasta de migrations (ela é devolvida no passo 5)
mv supabase/migrations /tmp/migrations-off && mkdir -p supabase/migrations
supabase start

# 2. extensões que o esquema usa (sem elas: "type public.vector does not exist")
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 <<'SQL'
create extension if not exists "uuid-ossp" with schema extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists vector with schema public;
create extension if not exists citext with schema public;
create extension if not exists pg_trgm with schema public;
SQL

# 3. o esquema inteiro
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -q -f supabase/baseline.sql

# 4. o tempo real precisa reiniciar para enxergar as tabelas que acabaram de nascer
docker restart $(docker ps -q --filter name=supabase_realtime)

# 5. devolve a pasta de migrations (alguns testes precisam dela)
mv /tmp/migrations-off/* supabase/migrations/ && rmdir /tmp/migrations-off
```

A primeira vez demora: o `supabase start` baixa as imagens (alguns GB). Ao terminar, ele imprime
addresses and keys. The ones you will use:

| What | Address |
|---|---|
| Supabase API | `http://127.0.0.1:54321` |
| Postgres database | `postgresql://postgres:postgres@127.0.0.1:54322/postgres` |
| **Studio** (panel to view tables) | <http://127.0.0.1:54323> |
| **Mailpit** (fake email box: invitations, password recovery) | <http://127.0.0.1:54324> |

> Do not change the version of Postgres to `supabase/config.toml`: the baseline uses features that require the
> version that is there.

**If step 1 fails in the middle**, the migrations folder may have been left at `/tmp/migrations-off`.
Before anything else, return it with step 5 and check with `git status` that nothing is missing.

---

## 4. Configurar o ambiente (`.env.local`)

The app reads its settings from a file called `.env.local`, in the root of the project. He **never**
goes to GitHub (it's at `.gitignore`), because it keeps keys.

### 4.1 Generate the file from the bench that is standing

Glue the entire block together. It reads the keys from local Supabase and generates the encryption keys:

```bash
S="$(supabase status -o env)"
ler() { printf '%s\n' "$S" | grep "^$1=" | cut -d= -f2- | tr -d '"'; }
umask 077
cat > .env.local <<EOF
# --- Supabase local (lido de 'supabase status') ---
NEXT_PUBLIC_SUPABASE_URL=$(ler API_URL)
NEXT_PUBLIC_SUPABASE_ANON_KEY=$(ler ANON_KEY)
SUPABASE_SERVICE_ROLE_KEY=$(ler SERVICE_ROLE_KEY)
SUPABASE_DB_URL=$(ler DB_URL)

# --- Endereço do app ---
NEXT_PUBLIC_APP_URL=http://localhost:3000

# --- Chaves de criptografia (geradas agora, só suas) ---
INTERNAL_SECRET=$(openssl rand -hex 32)
INTERNAL_CRON_SECRET=$(openssl rand -hex 32)
IMPERSONATE_COOKIE_SECRET=$(openssl rand -base64 32)
CPF_ENCRYPTION_KEY=$(openssl rand -base64 32)
WAHA_BYO_ENCRYPTION_KEY=$(openssl rand -base64 32)
AI_CRED_AES_KEY=$(openssl rand -base64 32)
LGPD_SIGNING_KEY=$(openssl rand -hex 32)
EOF
grep -c '=' .env.local   # deve mostrar 12
```

Check that the first four lines are **not** empty: `head -5 .env.local`. If they stayed, the
Supabase is not standing — return to chapter 3.

> **Pay attention to the URL.** `NEXT_PUBLIC_SUPABASE_URL` must start with `http://127.0.0.1` or
> `http://localhost`. If an `supabase.co` address appears, you are pointing to a bank in
> cloud — stop and correct. Tests running against a real database have already written test data in
> production on this project.

### 4.2 What each group means

| Variable | In simple words |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` / `ANON_KEY` | Where does the browser find the bank, and its public key |
| `SUPABASE_SERVICE_ROLE_KEY` | The bank's master key, which only the server uses. Never goes to browser |
| `SUPABASE_DB_URL` | Direct connection to Postgres, used by scripts |
| `NEXT_PUBLIC_APP_URL` | The address the app responds to |
| `*_SECRET`, `*_KEY` | Padlocks: protect CPF, AI and WhatsApp credentials, export links LGPD and internal routines |

**Only three variables are mandatory for the app to open in development** (those from Supabase). To the
the app only requires it in production — the rule is in `lib/env.ts`, in the functions `required` and
`requiredAlways`. Generating the padlocks anyway avoids errors when you save a key
of AI or a CPF.

The complete list of variables, with an explanation of each one, is at [`.env.example`](../.env.example)
and in the guide [`SETUP.md`](SETUP.md).

### 4.3 A secret that lives in the bank (only if you are going to touch integrations)

Capture webhooks, Nuvemshop, and WhatsApp's own credential use a key stored in **the
bank**, not at `.env.local`. Without it, screens like "Generate secret" respond
`encryption_unavailable`. The VPS installer always records this key; here, record once:

```bash
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -c \
  "insert into private.app_secrets (name, value) values ('nuvemshop_oauth_key', '$(openssl rand -hex 32)')
   on conflict (name) do nothing;"
```

---

## 5. Create the owner and open the system

DeskcommCRM **does not have an open registration screen**: the first user (the "owner") is created by a
script, exactly like the installer does on a VPS.

```bash
OWNER_EMAIL=voce@exemplo.com OWNER_PASSWORD='Uma-Senha-Forte-123' OWNER_ORG_NAME='Minha Loja Teste' \
  pnpm exec tsx scripts/bootstrap-owner.ts
```

It creates, without duplicating if run again: the user, the organization, the `admin` link and the
platform super administrator permission.

Now turn on the app:

```bash
pnpm dev
```

Open <http://localhost:3000>, enter the email and password above, and your own **onboarding**
system drives the rest (WhatsApp, AI, pipeline, team). You can skip parts-dependent steps
optional.

To check the health of the system: <http://localhost:3000/api/v1/health>. Without WhatsApp and without Redis
configured, it is normal for it to indicate these two parts as unavailable.

**Ready: you have DeskcommCRM running on your computer.** The rest of the booklet is about tinkering
him safely.

---

## 6. Optional parts: WhatsApp, AI, routines and email

Only call what your mover needs.

### Artificial intelligence

AI keys **do not** go to `.env.local`: the owner registers them on the screen, in
**IA › Credenciais** (`/app/ai/credentials`), escolhendo o provedor (OpenRouter, Anthropic,
OpenAI, Google…). The key is encrypted in the bank with the `AI_CRED_AES_KEY` that you generated. To
test the chatting agent, you need a real key from some provider.

### WhatsApp (WAHA)

WhatsApp passes through WAHA, which runs on Docker. The complete step-by-step guide — generate the key, hash
SHA-512, the webhook secret, and a public address with `ngrok` — is in
[`SETUP.md`](SETUP.md), section "3. WAHA — WhatsApp". Summary: fill in `WAHA_API_KEY`,
`WAHA_API_KEY_SHA512`, `WAHA_HMAC_SECRET`, `WAHA_API_BASE_URL=http://localhost:3030` e
`WAHA_WEBHOOK_BASE_URL` on `.env.local`, and then go up just WAHA:

```bash
docker compose --env-file .env.local up -d waha
```

`--env-file` matters: without it, Docker looks for the keys in a file `.env` and uploads WAHA without
password. The address through which WAHA notifies the app about new messages comes from `WAHA_HOOK_BASE_URL`
(see `docker-compose.yml`); with the app at `pnpm dev`, it is `http://host.docker.internal:3000`.
The WAHA panel is at <http://localhost:3030/dashboard/>.

> On a Mac with an Apple chip (M1 onwards), the WAHA image runs emulated (`linux/amd64`): it works,
> but it is slower.

### Rotinas (crons) e o worker

On the VPS, a scheduler calls the system routines (draining the event queue, follow-ups,
prospecting). With `pnpm dev`, no one calls them. When your change depends on them, open a second
terminal:

```bash
pnpm dev:crons   # chama as rotinas a cada 15 s (precisa do app no ar)
pnpm worker      # o processador de eventos e do agente de IA
```

### Redis

Without `UPSTASH_REDIS_REST_URL` in `.env.local`, the request limit uses an in-memory counter —
perfect for developing. **Do not** fill in this variable pointing to a Redis that is not in
foot: some tests start waiting 15 s for it and fail.

### Email

Login emails (invitation, password recovery) go to **Mailpit**,
<http://127.0.0.1:54324>. Emails from the CRM itself (via SMTP or Resend) are turned off while
the variables are empty — which is exactly the state of a new installation, and good to test.

---

## 7. Everyday life: on, off, update

| Quero… | Comando |
|---|---|
| Connect the bank | `supabase start` (Docker must be open) |
| Ligar o app | `pnpm dev` |
| Disconnect the bank (the data remains) | `supabase stop` |
| See the tables | Studio: <http://127.0.0.1:54323> |
| Erase everything and start from scratch | `supabase stop --no-backup`, then the entire chapter 3, 4.3 (the bank secret was included) and 5 |

If one day `supabase start` complains about a migration, call the entire block of
chapter 3.2: it is safe to repeat.

### Bring project news

The project changes every day. Before starting any work:

```bash
git fetch upstream
git merge upstream/main          # traz as novidades para o seu ramo, sem apagar nada seu
pnpm install                     # caso as dependências tenham mudado
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -q -f supabase/baseline.sql
```

The last line applies the incoming bank changes. The baseline is **idempotent**: apply
new doesn't duplicate or break anything — that's exactly what `update.sh` does on customers' VPS.

**Never** use `git reset --hard` or `git push --force` to "update": these commands erase
work. If `merge` reports conflict, stop and read both sides (or ask for help in PR).

---

## 8. Develop a feature without rework

### 8.1 Where is everything

```
app/                 telas (App Router) e a API em app/api/v1/
  app/               telas de quem está logado: inbox, kanban, contatos, IA, configurações…
  api/v1/            a API REST
components/          componentes React (ui/, inbox/, kanban/…)
lib/                 regras de negócio: supabase/, ai/, channels/, routing/, i18n/, navigation/…
workers/             processadores da fila de eventos
supabase/            baseline.sql (o esquema) e migrations/ (o histórico)
tests/               unit/, e2e/ (Playwright), invariants/ (banco real), shell/
.changes/            os avisos de release (capítulo 11)
docs/                documentação — o mapa é docs/index.md
```

### 8.2 Before coding

1. **Choose an issue** from <https://github.com/melgarafael/DeskcommCRM/issues> (look for the
tags `good first issue` and `help wanted`) and comment **"I got this"**. A maintainer assigns the
you. No response in 48h, start and say so in PR.
2. **Read the doctrine** of what you are going to play: [`CLAUDE.md`](../CLAUDE.md) is the law of the project;
[`AGENTS.md`](../AGENTS.md) is the version for any AI; [`docs/current-state.md`](current-state.md)
tells you what's ready and what's broken.
3. **Bring `main`** (chapter 7) to get updated.

### 8.3 The rules that bring PR down the most

There is no need to memorize the entire `CLAUDE.md` on the first day. These are the ones that cost the most:

| Rule | In simple words |
|---|---|
| **Every customer table has `organization_id` and RLS** | Each company only sees its own data. New table without this leaks data among customers |
| **Change of bank comes out as "triple"** | (1) new file at `supabase/migrations/`, (2) idempotent block at the end of `supabase/baseline.sql` and (3) a line `-- manifest: <o quê e por quê>` in the header of `.sql` itself. Without the baseline, the change never reaches those who have already installed it |
| **All outside data passes through Zod** | Request body, webhook, environment variable: validated before use |
| **The API responds with `ok()` / `fail()`** | Success and error formats live in `lib/api/wrappers.ts` |
| **Screen text goes through `t("...")` and gains Spanish** | The product speaks Portuguese and Spanish; new sentence without translation in `lib/i18n/dicionario.ts` fails the CI. Don't speak Spanish? Send it anyway and let us know in PR |
| **New screen has door** | Declare it at `lib/navigation/registry.ts`, otherwise no one will reach it without typing the URL |
| **No `console.log`** | Use `lib/logger.ts`. The lint just *warns* — the review fails |
| **Feature does not mention supplier** | The functionality code does not call WAHA, Meta, etc. by name; passes through the channel layer. Check it out with `pnpm lint:channels` |
| **The brand is not changed in the code** | Your installation's name and logo live in the database and on the Settings › Brand |

If your piece is something alive in the system (lead, agent, follow-up, screen, worker), also answer the
**Living System Checklist** at [`doctrine/sistema-vivo.md`](doctrine/sistema-vivo.md): all
The piece has an entrance, exit, registration, screen, door and a way of not dying in silence.

### 8.4 The duty cycle

```
issue → "pego esta" → ramo novo → código → teste que fica vermelho sem o conserto
      → sabotagem (cap. 9.3) → verificações (cap. 9) → prova pela tela (cap. 10) → PR (cap. 11)
```

Commits follow the *conventional commits* pattern, in Portuguese, in the imperative:
`fix(agenda): a consulta remarcada não some do dia`.

---

## 9. Test: the check ladder

### 9.1 The steps

Rotate from top to bottom. The first ones are fast and catch most of the problems.

| Command | What gives | Do you need Docker? | When to run |
|---|---|---|---|
| `pnpm cercas` | Structural guards: baseline, docs, workflows, Spanish, release fragments — what most disapproves of PR | No | Always |
| `pnpm typecheck` | The TypeScript types, including in tests | No | Always |
| `pnpm lint` | Style and common mistakes | No | Always |
| `pnpm lint:channels` | No features citing supplier | No | Always |
| `pnpm test:unit` | All unit tests in the repository | No | Always |
| `pnpm test:shell` | The VPS installation and upgrade scripts | No | If you touched `hostgator-setup-kit/`, `Dockerfile*` or `docker-compose*` |
| `pnpm test:db` | Postgres clean + baseline installed and reapplied + bank laws (isolation between companies) | **Yes** | If you touched bank, RLS, permissions, routing, automations |
| `pnpm build` | The app compiles in production mode | No | Before PR |
| Playwright | The journey through the screen | **Yes** | If touched screen or stream (chapter 10) |

CI runs all this again in your PR. Running beforehand only saves the round trip.

### 9.2 Read the `test:unit` result without making a mistake

Two traps have already cost PRs here:

- **`pnpm test:unit` is not `vitest run tests/unit`.** The script runs the entire repository, including
the tests that live next to the code at `lib/`, `app/` and `components/`. Rotate just the folder
`tests/unit` gives a smaller green.
- **Do not cut the output with `tail`.** Save everything in a file and read the footer:

```bash
pnpm test:unit > /tmp/vt.log 2>&1; echo "exit=$?"
grep -aE "Test Files|Tests " /tmp/vt.log | tail -2        # o rodapé: esta é a resposta
grep -aE "^ *FAIL " /tmp/vt.log | sed 's/ > .*//' | sort | uniq -c   # quais arquivos falharam
```

To run a file only while working: `pnpm test:unit caminho/do/arquivo.test.ts`.

> **Red that is not yours:** `lib/ai/dispatcher/rate-limit.test.ts` fails if your `.env.local`
> has `UPSTASH_REDIS_REST_URL` pointing to an off Redis. Remove the variable (chapter 6).

### 9.3 Sabotage: proving that your test monitors

A test that remains green when the fix comes out doesn't protect anything. After **committing**:

1. Undo only the fix line (not the entire commit).
2. Predict how many tests will fail, and which ones.
3. Rotate and check if it clicks.
4. Restore the fix and check that it is there again (`git diff` empty, and the fix is present).

Write in PR: *"sabotage: 1 red out of 12, as predicted"*. **Commit before sabotage** — sabotage
unsaved work has deleted fixes on this project more than once.

---

## 10. Test on screen with Playwright

Playwright is a robot that opens a real browser, clicks and reads the screen like a person would.
In this project, it is **proof that the experiment works** — API call (`curl`) proves the
server, not what the user sees. Source of income:
[`receita-e2e-local.md`](../.agents/skills/deskcomm-contribute/references/local-e2e-recipe.md) and,
above it, [`.github/workflows/e2e.yml`](../.github/workflows/e2e.yml) himself.

### 10.1 Prepare (once)

Screen tests run in a **separate environment** from your `.env.local`, so they never write to the
wrong bank. Make it in your own working copy (*worktree*), next to the project — not in `/tmp`,
that the system cleans itself:

```bash
git worktree add ../deskcomm-e2e HEAD && cd ../deskcomm-e2e
pnpm install                                         # node_modules de verdade, nunca um atalho
pnpm exec playwright install --with-deps chromium    # o navegador do robô
```

With the local Supabase already connected (chapter 3):

```bash
pnpm e2e:env     # gera o .env.e2e apontando para o Supabase LOCAL (recusa qualquer outro)
pnpm e2e:build   # compila o app em modo produção, como na VPS
cp .env.e2e .env.local && pnpm exec tsx scripts/seed-e2e-credentials.ts   # cria os usuários de teste
```

Test users have emails `e2e-admin@deskcomm.test`, `e2e-manager@…`, `e2e-agent@…`,
`e2e-viewer@…` and `e2e-dono@…`. Some specs ask for extra data; the header of each one says which one
`scripts/seed-e2e-*.ts` rotate. The CI always runs these three:

```bash
pnpm exec tsx scripts/seed-e2e-escalation.ts
pnpm exec tsx --env-file=.env.local scripts/seed-e2e-capabilities-missing.ts
pnpm exec tsx scripts/seed-e2e-followup-agent.ts
```

### 10.2 Rotate

```bash
pnpm exec playwright test tests/e2e/credenciais-de-ia.spec.ts --reporter=list   # uma spec
pnpm exec playwright test tests/e2e/credenciais-de-ia.spec.ts --headed          # vendo o navegador
pnpm exec playwright test --ui                                                  # painel interativo
pnpm exec playwright test tests/e2e/<spec>.spec.ts --trace on                   # grava o passo a passo
pnpm exec playwright show-trace test-results/<pasta>/trace.zip                  # assiste à gravação
```

Playwright itself connects the app (`next start`) to port 3001; no need to leave `pnpm dev`
connected. Run **one spec at a time** — the entire suite is the task of CI, which divides it into parts.

**Did you change the app's code?** Run `pnpm e2e:build` again first: the test uses the compiled app.

**Read the footer, not the symbols.** A ✘ could be a test marked "expected failure". THE
answer is the final line: `N passed`, `N failed`.

### 10.3 Write a spec

Use a short spec that already exists as a template, for example
[`tests/e2e/credenciais-de-ia.spec.ts`](../tests/e2e/credenciais-de-ia.spec.ts). The skeleton:

```ts
/**
 * Jornada: <o que a pessoa faz> — e o defeito que esta spec impede de voltar.
 */
import { test, expect } from "./helpers/test";               // sempre daqui, nunca de @playwright/test
import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

let creds = lerCreds();

test.describe("Nome da jornada", () => {
  test("[P0] o que a pessoa vê quando faz X", async ({ page }) => {
    creds = await loginComoAdmin(page, creds);
    await page.goto("/app/<tela>");

    const nome = `E2E ${Date.now()}`;                          // dado com nome único
    await page.getByRole("button", { name: /adicionar/i }).click();
    // … preencher, salvar …

    await expect(page.getByText(nome)).toBeVisible();         // confira o VALOR, não só a presença
    // … apagar pela própria tela o que a spec criou …

    await page.screenshot({ path: "evidence/<nome-da-spec>.png", fullPage: true });
  });
});
```

Mold rules:

- **Check the value, not the presence.** "The button exists" doesn't prove anything; exact text, count, and
layout measurements via `getBoundingClientRect` / `getComputedStyle` prove. Nothing "by eye".
- **Prefer roles and text** (`getByRole`, `getByText`) over fragile CSS selectors.
- **Clean up what you created**, preferably from the screen itself.
- **Evidence** (prints) in `evidence/` — this folder goes to git.
- **Registre a jornada** em [`docs/testing/user-journey-map.md`](testing/user-journey-map.md), com a
priority (`[P0]` is first impression: login, onboarding, first lead).
- **Place the spec in the CI**: add the name to one of the `SPECS_PARTE_N` lists of the
`.github/workflows/e2e.yml` — or `FORA_DO_CI`, with the reason written, if it depends on
WhatsApp, real email or store. Test `tests/unit/e2e-cobertura-completa.test.ts` fails spec
which is nowhere.
- Run `pnpm typecheck` later: the spec is also TypeScript.

To discover selectors without guessing, the Playwright recorder writes code while you
clica: `pnpm exec playwright codegen http://localhost:3000` (com o `pnpm dev` ligado).

### 10.4 When it doesn't work

No Docker, no memory or no time? Send what you managed to prove (unit tests + what you
tested it by hand, step by step, with what you saw) and write in the PR *"unmeasured screen test: <motivo>"*.
The screen test remains with whoever maintains the project — it is the public agreement, not your fault.

---

## 11. Abrir o Pull Request

### 11.1 The pre-flight

Before opening, run the script that measures the same thing that the review will measure:

```bash
bash .agents/skills/deskcomm-contribute/scripts/pre-voo.sh
```

It points out: branch behind `main`, files that are not from the product (your brand, your
`.env`), secret leaked in diff, `console.log` new, migration without triple, release fragment,
and whether your commits are signed with your email.

### 11.2 The release notice (`.changes/`)

If your change is **noticed by those who operate a VPS**, create a file `.changes/<nome-curto>.md`:

```markdown
---
impacto: capacidade_nova        # nada_mudou | capacidade_nova | exige_acao
secao: adicionado               # adicionado | alterado | corrigido
titulo: O que muda, na voz de quem usa
---
Um parágrafo do ponto de vista de quem opera. Crédito: @seu-usuario.
```

Check the format with `pnpm release:conferir`. **Never** write a version section
(`## [1.x.y]`) on `CHANGELOG.md`: the version number is automatically calculated at the release cut.
If you forget the fragment, that's okay — whoever tries it writes it down, with your name.

### 11.3 Send and open

```bash
git push -u origin fix/o-que-voce-conserta
gh pr create --repo melgarafael/DeskcommCRM --fill --web
```

The PR form already includes the checklist. In the text, write:

- **What changes for whoever uses it** (1 to 3 sentences) and `Closes #<número da issue>`.
- **What you measured**: the commands and the footer of each one, the sabotage, the screen test.
- **What you DIDN’T measure** — and why. This is the field that helps the reviewer the most.

### 11.4 After opening — which looks like an error and isn't

- **The tests are stopped "awaiting approval"** in their first PR: it's GitHub's rule for those who
never contributed. A maintainer releases; from the second PR onwards it runs alone.
- **A maintainer pushed a commit to your branch**: with "Allow edits by maintainers" turned on, the
project can bring to `main` or make a mechanical adjustment, always as a new commit and notifying.
Before your next push, run `git pull --no-rebase`.
- **Don't close your PR** thinking you made "noise". Fork PR is exactly the right way to contribute.

Acompanhe o CI com `gh pr checks --watch`.

---

## 12. Contribute with the help of an AI

### 12.1 The guides are already in the repository

The `.agents/skills/` folder contains **guides** that the wizards load by themselves when opening the project:

| Guide | When it comes into action |
|---|---|
| `deskcomm-contribute` | Contribute: PR ruler, pre-flight, sabotage, screen proof |
| `deskcomm-doctrine` | Writing or reviewing code: the `CLAUDE.md` rules |
| `living-system` | Create a new part of the system (screen, worker, metric…) |
| `deskcomm-install` | Instalar numa VPS |
| `deskcomm-prompt`, `deskcomm-metrics`, `deskcomm-new-customer`… | Operate and tune an installation |

In Claude Code, call by name with `/deskcomm-contribute`; in the Codex, `$deskcomm-contribute`; us
Otherwise, ask in Portuguese ("I want to contribute to DeskcommCRM").

Assistants also read the [`CLAUDE.md`](../CLAUDE.md) (Claude Code) or the
[`AGENTS.md`](../AGENTS.md) (the others). You don't need to paste the doctrine.

### 12.2 Texts ready to paste

**Set up the environment with me:**

> Read `docs/apostila-contribuidor.md` and take me through chapters 1 to 5, one step at a time.
> Before each command, say in one sentence what it does. After each one, check the result
> and only then follow. If something fails, look for the cause in chapter 13 before trying something else.

**Implement an issue:**

> I want to resolve issue #<N> from DeskcommCRM. Load the guide `deskcomm-contribute`. Before
> codar: read the issue, the `CLAUDE.md` and the code it touches, and show me a short plan with the
> files that will change and the test that will turn red without the fix. Only code after
> I approve the plan.

**Write the test on the screen:**

> Write a spec Playwright in `tests/e2e/` for the journey <descreva>, following chapter 10.3
> from the booklet and the `tests/e2e/credenciais-de-ia.spec.ts` template. Assert values, not presence.
> Register the spec in `SPECS_PARTE_N` of `e2e.yml` and the journey in `user-journey-map.md`. Rotate the
> spec and show me the footer.

**Review before PR:**

> Rotate the pre-flight (`.agents/skills/deskcomm-contribute/scripts/pre-voo.sh`) and the flight ladder
> chapter 9 of the booklet. For each item, show the command and output footer. Then write the
> body of the PR with sections "what changes", "what I measured" and "what I DIDN'T measure".

### 12.3 Context block for AI

If your assistant doesn't load the guides, paste this block at the beginning of the conversation:

```text
CONTEXTO — DeskcommCRM (contribuição)
- Repo: github.com/melgarafael/DeskcommCRM. Doutrina: CLAUDE.md (autoridade) e AGENTS.md. Mapa: docs/index.md.
- Stack: Next.js 16 App Router + React 19 + TypeScript estrito + Tailwind + shadcn/ui; Supabase (Postgres+RLS);
  Zod; Vitest; Playwright. Node 22, pnpm 9.15.9.
- Banco local: `supabase start` SEM supabase/migrations + `psql -f supabase/baseline.sql`. A cadeia de
  migrations não sobe do zero; nunca use `supabase db push`.
- Multi-tenant: toda tabela de cliente tem organization_id + RLS (tenant_isolation_<tabela>_all via
  fn_user_org_ids()). Service role exige filtro manual de organization_id, vindo de fonte confiável, nunca do body.
- Mudança de schema = tripla: migration nova em supabase/migrations/ (<timestamp>_<NNNN>_<slug>.sql, com
  `-- manifest:` no cabeçalho) + apêndice idempotente no fim do supabase/baseline.sql. Função nova em public:
  `revoke execute ... from public, anon`.
- API: /api/v1/, snake_case, respostas via ok()/fail() de lib/api/wrappers.ts; Zod em todo input externo;
  getUser() nunca getSession(); audit log em mutação; sem console.log (lib/logger.ts).
- Texto de tela: t("...") + linha em espanhol em lib/i18n/dicionario.ts. Tela nova: lib/navigation/registry.ts.
- Features não nomeiam fornecedor (pnpm lint:channels). Marca vive no banco, não no código.
- Verificações: pnpm cercas, typecheck, lint, lint:channels, test:unit (sem caminho; ler o rodapé),
  test:shell (kit/Docker), test:db (schema/RLS), build. Prova de UI = Playwright em ambiente fresco
  (.env.e2e local), spec registrada em SPECS_PARTE_N do .github/workflows/e2e.yml.
- Release: fragmento em .changes/<kebab>.md (impacto/secao/titulo); nunca editar versão no CHANGELOG.md.
- Git: ramo novo a partir de upstream/main; nunca reset --hard, push --force ou rebase de commit publicado.
- Antes de afirmar "funciona"/"passou": mostrar o comando e a saída. Declarar o que não foi medido.
```

### 12.4 Three precautions with AI

1. **Ask for the evidence, not the sentence.** "Passed" without the command footer is not proof. Always ask for
command and output.
2. **Don't let the AI erase to "refresh".** If it suggests `reset --hard`, `push --force` or
delete folders to resolve a conflict, refuse and ask for the path from chapter 7.
3. **Changing banks without the triple does not reach anyone.** If the AI created a migration, check that
`baseline.sql` also changed in the same commit (the guard in chapter 2.3 warns).

---

## 13. Did it go wrong? Common Problems

| Symptom | Probable cause | What to do |
|---|---|---|
| `docker: command not found` or `Cannot connect to the Docker daemon` | Docker not installed or closed | Open Docker Desktop and wait for it to say "running" |
| `type public.vector does not exist` | Extensions not created before baseline | Run step 2 of chapter 3.2 and apply the baseline again |
| The bank went up, but it is **empty** | Used `supabase db push` or let the migrations apply | Use the recipe from chapter 3: the scheme comes from `baseline.sql` |
| `Variáveis de ambiente inválidas` when turning on the app | `.env.local` missing or with Supabase keys empty | `head -5 .env.local`; if empty, redo chapter 4.1 with Supabase on |
| `Error: supabaseUrl is required` | Ditto | Ditto |
| `Invalid JWT` | Keys from another Supabase (e.g. another local project, or one from the cloud) | Generate `.env.local` again (chapter 4.1) |
| Port 3000 busy | Another program using the port | `pnpm dev --port 3005` and adjust `NEXT_PUBLIC_APP_URL` |
| Supabase does not connect: port 54321/54322 busy | Another project Supabase connected to the computer | `supabase stop --project-id <outro>` or close the other project |
| Turbopack refuses `node_modules` "out of filesystem root" | `node_modules` is a shortcut (symlink) | Run `pnpm install` inside that copy |
| `encryption_unavailable` when generating secret | The key is missing from the bank | Chapter 4.3 |
| `.env.e2e aponta para um Supabase que não é local` | The lock against testing in production worked | Turn on local Supabase and run `pnpm e2e:env` again |
| `rate-limit` tests take 15 s and fail | `UPSTASH_REDIS_REST_URL` pointing to Redis off | Remove the variable from `.env.local` |
| Spanish test (`i18n-espanhol-cobre-a-tela`) fails | New screen phrase without translation | Add the line to `lib/i18n/dicionario.ts` |
| Spec new fails `e2e-cobertura-completa` | The spec is not in `e2e.yml` | Chapter 10.3, item "Place the spec in the CI" |
| `git push` declined at `main` | Chapter 2.3 guard worked | Create a branch (chapter 2.4) |
| WAHA very slow on Mac | `amd64` emulation on Apple chip | Normal; use WhatsApp only when the change is necessary |

Didn't find it here? The [`SETUP.md`](SETUP.md) guide has a *Troubleshooting* section for integration.
Open questions: [GitHub Discussions](https://github.com/melgarafael/DeskcommCRM/discussions).
Bug: [open an issue](https://github.com/melgarafael/DeskcommCRM/issues/new/choose).

---

## 14. Glossary

| Term | What is |
|---|---|
| **Baseline** | The file `supabase/baseline.sql`, with the entire database schema. This is what applies to a new installation and each update |
| **Branch / branch** | A separate line of work in git. Every change is born in your |
| **CI** | The automatic tests that GitHub runs throughout PR |
| **Commit** | A "save" registered in git, with message |
| **Docker / container** | Program that runs isolated services on your computer, like mini-computers |
| **Fork** | Your copy of the project at GitHub |
| **Idempotent** | Which can be applied several times with the same result, without duplicating or breaking |
| **Migration** | A file that describes a change in the bank. It is in the history at `supabase/migrations/` |
| **Multi-tenant / tenant** | Several clients (companies) in the same system, each seeing only what is theirs |
| **Playwright** | The robot that tests on the screen, in a real browser |
| **PR (Pull Request)** | The request for your change to enter the project |
| **RLS** | *Row Level Security*: the Postgres rule that hides another company's lines |
| **Seed** | Script that creates test data (users, organizations) |
| **Spec** | A test file from Playwright (`tests/e2e/*.spec.ts`) |
| **Supabase** | The set of bank + login + files + real time that the system uses |
| **VPS** | A rented server, where the customer installs DeskcommCRM |
| **WAHA** | The service that connects the system to WhatsApp |
| **Worktree** | A second workbook from the same repository, with another branch |
| **Zod** | The library that validates data arriving from outside |

---

*This booklet describes commands, not numbers, on purpose: numbers get old, commands measure.
Found a step that no longer works? Fix it here and open a PR — it's a great first
contribution.*
