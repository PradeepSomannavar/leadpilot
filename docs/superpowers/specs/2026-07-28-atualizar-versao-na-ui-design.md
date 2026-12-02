# Update DeskcommCRM from the screen itself

**Date:** 2026-07-28
**Branch:** `feat/atualizar-pela-ui`
**Status:** approved design, ready for implementation plan

---

## 1. Problem

Whoever hosts DeskcommCRM on a VPS updates today like this: open a terminal, connect via SSH
(`ssh -p 22022 root@IP`), go to the project folder and run `bash hostgator-setup-kit/update.sh`.

The product is distributed to people who do not program. Most people don’t know how to do this — and they don’t
knowing means running an old version forever, without security fixes and without
new features. The update must be made in one click within the CRM itself.

`update.sh` already does the hard part and does it well: checks if there is a new version, backs up the database
before touching anything, update the code, re-apply `baseline.sql` (idempotent and
self-healing), raises the new image and confers health in the end. **This work does not rewrite the
update — gives her an on-screen trigger.**

## 2. The constraint that defines the design

The app runs inside a container (`ghcr.io/melgarafael/deskcommcrm`) without any host volumes.
A container does not run `git` on the host nor `docker compose up -d`. Give him the Docker socket
would solve it — and turn any security flaw in the CRM into root access to the entire VPS.
Discarded.

The solution is to reverse the direction: **the app publishes an intention; an agent already living on the host reads the
intention and runs a versioned script in the repository.** The host already does exactly this every
minute for `event-log-drain` (cron installed by `install.sh`, authenticated with
`Authorization: Bearer $INTERNAL_SECRET`). We reuse the mechanism — no new port, no socket,
without volume, without changing the `docker-compose.prod.yml`.

What crosses the boundary is a boolean, not a command. Even with the app compromised, the
attacker does not choose *what* runs on the host — only *when* the `update.sh` of the signed tag runs.

### Alternatives discarded

| Alternative | Why not |
|---|---|
| Docker socket mounted on the container | Security flaw in CRM turns into root on the host. |
| Watchtower (image auto-update) | Changes the image but doesn't make `git` of `baseline.sql` → new app on old bench. And updating without a human gate scares those who depend on CRM to work. |
| Button that only teaches the command | It doesn't solve the declared problem ("few know how to do it"). It becomes the fallback state, not the solution. |

## 3. Decisions made

1. **The update target is the last SemVer tag, not the top of `main`.** The CHANGELOG.md of
repository is already Keep a Changelog in pt-BR, with section "⚠️ Requires attention" written for the
self-hoster read before updating. Following tags gives you control over what comes into your
client and gives the screen a curated text to display. Consequence: `update.sh` starts doing
tag checkout and pulling versioned image.
2. **The warning only lives at the footer of the sidebar.** No banner at the top. Discreet, always within reach,
zero noise in daily work.
3. **The person who can update is `is_platform_admin`**, do not have an organization role. The `install.sh` already
promotes the first owner to `platform_admins` — literally "the owner of the server". In a CRM
with multiple orgs, org B's admin doesn't restart everyone's server.
4. **Those who cannot act are not warned.** Ordinary users see the version in gray, it never alerts them.
Warning without available action is just anxiety.

## 4. Architecture

```
VPS (host)                                  container do app
┌────────────────────────────┐              ┌──────────────────────────┐
│ cron */5min → agent.sh     │              │  Next.js                 │
│  1. git fetch --tags       │──POST /api/v1/system/agent──▶  grava    │
│     versão atual / última  │   bearer INTERNAL_SECRET     │  estado  │
│  2. lê a resposta       ◀──│──{update_requested, run_id}──│          │
│  3. se pedido:             │              │                          │
│     flock + update.sh --to │              │                          │
│  4. reporta o desfecho  ───│──POST /api/v1/system/agent──▶            │
└────────────────────────────┘              │  ◀── GET /version ─── UI │
                                            └──────────────────────────┘
```

A single call direction: host → app. The app never reaches the host.

### 4.1 `hostgator-setup-kit/agent.sh` (novo)

Run by cron every 5 minutes, installed by `install.sh` **and** by `update.sh` (same
function in `_common.sh` which today installs the drain cron).

1. `git fetch --tags --quiet`
2. Resolve **current version**: `git describe --tags --exact-match HEAD`; if the HEAD is not
in a tag (non-release installation), report the short SHA and mark `off_release: true`.
3. Resolve **last available**: `git tag -l 'v*' --sort=-v:refname | head -1`.
4. If there is a new version, read the CHANGELOG **of the new tag**: `git show <tag>:CHANGELOG.md`. If there is not,
the field is empty.
5. `POST /api/v1/system/agent` com `kind: "heartbeat"`.
6. If the answer brings `update_requested: true`, run under `flock`:
`bash update.sh --to <tag>`, capturing the output in a log file.
7. **Reports each completed step** (`kind: "run_progress"`) while the app is still up:
`backup`, `codigo`, `banco`. From `app` the container restarts and the `POST` stops
pass — is expected, and the screen covers this interval with "restarting…".
8. When finished, `POST` with `kind: "run_result"` — with retry (backoff until ~2 min), because the app
Just got back and may still not be responding.

The agent doesn't decide anything other than "is there a new tag?". Like the slow steps (bank backup and
re-application of `baseline.sql`) happen **before** the restart, the progress that the screen shows is
real during almost the entire waiting time — it is not a decorative progress bar.

The agent doesn't decide anything other than "is there a new tag?" — whoever interprets the CHANGELOG and who authorizes it is
o app.

### 4.2 Routes

**`POST /api/v1/system/agent`** — authentication by `Authorization: Bearer <INTERNAL_SECRET>`
(or `INTERNAL_CRON_SECRET`), constant-time comparison, same as existing cron routes.
Body validated by discriminated union in Zod:

```ts
{ kind: "heartbeat",
  current_version: string,      // "v1.0.0" ou sha curto
  current_sha: string,
  off_release: boolean,
  latest_version: string,
  changelog: string }           // CHANGELOG.md cru da tag nova (vazio se não há), teto de 64 KB

{ kind: "run_progress",
  run_id: uuid,
  step: "backup" | "codigo" | "banco" }

{ kind: "run_result",
  run_id: uuid,
  status: "success" | "failed" | "failed_rolled_back",
  log_tail: string }            // últimas ~40 linhas, teto de 16 KB
```

Response in all three cases: `{ data: { update_requested: boolean, run_id: uuid | null } }`.

**`GET /api/v1/system/version`** — session + `is_platform_admin`. Returns state to the UI:
current version available, CHANGELOG section already extracted, agent health and run in progress,
if there is.

**`POST /api/v1/system/update`** — session + `is_platform_admin`. Create the run at `dispatched` and
mark `update_requested_at/by`. Reject with `update_already_running` if there is already an active run.
Emite `system.update_requested` no `api_audit_log`.

CHANGELOG is interpreted in the app, in TypeScript (not in `awk` in bash), precisely so that the
extractor is a pure function testable on Vitest.

### 4.3 Bank

Migration versioned in `supabase/migrations/` + idempotent appendix in `supabase/baseline.sql`
+ line in `MANIFEST.md`, according to the doctrine of migrations.

**`system_version`** — singleton (one line, `check (id = 1)`):
`current_version`, `current_sha`, `off_release`, `latest_version`, `changelog_raw`,
`agent_last_seen_at`, `update_requested_at`, `update_requested_by`.

**`system_update_runs`** — append history:
`id`, `from_version`, `to_version`, `status`, `last_step`, `requested_by`, `dispatched_at`,
`finished_at`, `log_tail`.

Neither has `organization_id`: they are state of the instance, not the tenant. **None
RLS policy is created**, which means that `authenticated` and `anon` do not read anything from the
PostgREST; all access goes through routes with service role, which check `is_platform_admin`.
Same pattern as `platform_admins`.

### 4.4 Run state machine

```
(sem run) ──POST /update──▶ dispatched ──run_progress──▶ (mesmo estado, last_step avança)
                                 │       ──run_result──▶ success
                                 │                       failed
                                 │                       failed_rolled_back
                                 └──sem notícia por 15 min──▶ unknown (derivado, não gravado)
```

`unknown` is not reported by anyone: it is derived on reading, comparing `dispatched_at` with the
clock. A dead agent cannot announce his own death.

The app writes **only** the transition to `dispatched` — that's the only time it knows how
I'm sure the order came out (he just answered it himself). From then on, the person writing is the
agent. This closes the classic hole: the app crashes in the middle of the update and no one knows if it
it started. Invalid transition (e.g. `success` → `failed`) is rejected by the route.

### 4.5 Changes to `update.sh`

- Accept `--to <tag>`. No argument, resolves last tag alone — terminal use
remains identical to today.
- Exchange `git pull --ff-only` for tag checkout. The host repository lives in HEAD
highlighted, which is correct for an installation: it follows releases, not development.
Installation that is currently at the top of `main` (`off_release`) is taken to the last tag in the
first update — the screen explains this before clicking.
- Goes up `APP_IMAGE=ghcr.io/melgarafael/deskcommcrm:<versão>` instead of `latest`.
- Before `docker compose pull`, saves the digest of the running image
  (`docker inspect --format '{{.Image}}'`) para permitir a volta.

## 5. The screen

### 5.1 Sidebar footer

Above the "Collapse" button, always present:

```
┌─ sidebar ───────────┐
│  Inbox              │
│  ...                │
│  Configurações      │
├─────────────────────┤
│ ● Nova versão       │   ← só para quem é dono do servidor
│   1.1.0 disponível  │
├─────────────────────┤
│  « Recolher         │
└─────────────────────┘
```

Nothing new — or for those who don't own it: `versão 1.0.0` in gray, small text, not clickable.
With the sidebar collapsed: just the dot over the number, with `title`.

### 5.2 `/app/settings/atualizacao`

Page, non-modal: a two-minute progress with a server restart in between does not fit into a
modal.

**Status "up to date"** — "You are on version 1.0.0, the most recent." + date of last check.

**"New" status** — new version highlighted; **what changes** rendered from the
CHANGELOG of that version (the curated text in pt-BR, never a commit message); if the section contains
**⚠️ Requires attention**, this block appears above the button, highlighted. `Atualizar agora` button
accompanied by the honest phrase: *"the system goes offline for about 2 minutes and comes back on its own. I do
a backup of the bank before."*

**"Updating" status** — steps with status (backup → code → bank → app → checking health),
powered by polling. When the app crashes, polling fails: the screen shows "restarting…", no
error. This is expected behavior, and the screen reconnects on its own.

**"No agent" status** — no heartbeat, or the last one is more than 24 hours old: *"I can't get it
talk to the server. Meanwhile, anyone who has access can run:"* + command with copy button.

This fourth state is not a treated error: it is the anti-death piece required by System doctrine.
Alive. A feature that depends on a cron on the host dies silently if the cron disappears. Transform
the absence of signal on a screen that teaches the manual path causes the failure to degrade to the
Today's behavior — never stop a button that does nothing. It is also the state of all
existing installation before the first manual update, that is, it **is** the installation instruction
bootstrap.

## 6. Failures and how the system responds

| Failure | Answer |
|---|---|
| New app doesn't go up | The agent re-uploads the digest saved before `pull` and reports `failed_rolled_back`. The screen: *"the update didn't work and I went back to the previous version. Your data is intact."* |
| Bank already migrated, app reverted | `baseline.sql` is additive and idempotent: the previous app runs on the new schema. The screen **says** that the bank did not return and indicates the backup + `restore.sh`. Promising schema rollback would be a lie. |
| Two clicks, or two competing crons | `flock` on the host (the second invocation leaves immediately) **and** refuses the route if there is already an active run. |
| Local change on VPS prevents checkout | Aborts **before** touching the bank and reports in Portuguese — behavior that `update.sh` already has. |
| Agent disappears in the middle | Run becomes `unknown` after 15 minutes without news; the screen asks to check the log and offers manual command. |
| Secret leaked in log | Bearer only in header, never in query string; comparison in constant time. |

Auditoria: `system.update_requested` (who clicked, from which version to which) and
`system.update_finished` (desfecho) no `api_audit_log`.

## 7. Bootstrap — the first time is still through the terminal

The agent that serves the button needs to be installed by an update. Who already has CRM running
need to execute **once** `bash hostgator-setup-kit/update.sh`; from then on the cron is
installed and you never need the terminal again. New installations are already shipped with the agent. That's it
inherent to the problem, not a limitation of the design, and the screen in the "no agent" state shows
exactly this command.

## 8. Verification

- **Unit (Vitest):** CHANGELOG section extractor — version present, version absent, with and without
"⚠️ Requires attention", malformed file, file above ceiling; run state machine —
every invalid transition rejected.
- **Invariants (`pnpm test:db`):** `system_version` and `system_update_runs` are not readable by
`authenticated`; `baseline.sql` applies to a new bank (`ON_ERROR_STOP=1`) and re-applies to a bank
  existente.
- **E2E Playwright, driving the screen** (DoD 12): owner sees the version in the footer; a signed `curl`
simulates the agent advertising 1.1.0; the sidebar lights up; the screen shows the CHANGELOG text; the
click `Atualizar agora` creates the run; a second `curl` from the agent confirms receipt and
returns success; the screen arrives at "You are on 1.1.0". Mirrored case: user `agent` does not see
the button. Visual evidence at `evidence/`.
- **Real test on VPS** (203.0.113.10): the complete cycle with a test tag, end to end.
Without this, the feature is not declared ready — E2E tests the screen, not the host.

## 9. Living System Checklist

- **Input:** agent's heartbeat (every 5 min) and owner's click.
- **Output:** `update.sh` executed on host, run recorded, entries in audit log.
- **Appears on the screen:** sidebar footer + update page, with live progress.
- **Anti-death:** absence of heartbeat turns into the "agentless" state, which teaches the manual path
instead of failing silently.
- **Live map:** `docs/architecture/` wins the "self-service update" piece with edges for the
host agent, the `api_audit_log` and the sidebar.

## 10. Out of scope

Update scheduling, zero-click auto-update, beta channel, and email notification
e-mail. None are necessary for "the layman can update himself"; all cost surface area
maintenance. They come in later, if there is real demand.
