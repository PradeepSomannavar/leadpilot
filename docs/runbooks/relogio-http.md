# HTTP clock for installation without minute scheduler

## When this runbook applies

The product path is self-host, and the scheduler comes with it: the service
Compose's `scheduler` beats each route to the cadence of the
`docker/scheduler/entrypoint.sh` (follow-up, dreno, dispatcher, agenda…). Esse
crontab is the **only** source of product scheduling, and
`tests/unit/cron-routes-scheduled.test.ts` keeps you glued to the directory
`app/api/v1/cron/` in both directions: fails cron route without scheduling and
schedule pointing to a route that does not exist.

This runbook is for the installation that **doesn't** have this service — hosting
managed without minute cron, or a deploy in which `scheduler` is not standing.
Then the clock needs to come from outside, striking `POST /api/v1/system/relogio/tick`.

### ⚠️ The HTTP clock does not replace `scheduler` — it is a subset

The tick executes the list `TAREFAS_DO_RELOGIO` of `lib/relogio/tarefas.ts`, which is the
minimum for follow-up, queue and event drain not to stop. The rest of the crontab
(schedule, agent dispatcher, retention, watchers…) **does not run** in this path.
To see today, in your tree, what is left out:

```bash
comm -23 \
  <(grep -oE 'api/v1/cron/[a-z0-9-]+' docker/scheduler/entrypoint.sh | sed 's|.*/||' | sort -u) \
  <(grep -oE 'id: "[a-z0-9-]+"' lib/relogio/tarefas.ts | sed 's/.*"\(.*\)"/\1/' | sort -u)
```

Whoever **can** climb the `scheduler` wants the `scheduler`. This runbook is what to do
when you can't.

## Why does it exist

Without anything crashing every few minutes:

1. o lead responde "SIM" no WhatsApp;
2. the message enters the database (inbox OK);
3. enrollment stays at `waiting_reply` / `cap_nome` forever.

O endpoint `POST /api/v1/system/relogio/tick` drena eventos, aplica respostas
inbound follow-ups and send pending fixed texts. Who needs to call
this endpoint every few minutes is an **outside cron** — free.

## Prerequisite: a single address for the UI and the webhook

The WAHA webhook has to hit the **same** installation that serves the UI and
`webhooks/in`. If the webhook domain points to a deploy and the UI points to
another, the tick goes in one installation and the "YES" arrives in the other — the follow-up is
stuck with the message visible in the inbox.

Confirme nos logs: `POST /api/v1/webhooks/waha` e `POST /api/v1/webhooks/in`
they have to arrive at the same place where the tick hits.

## Option A — GitHub Actions (free in public repo)

File: [`.github/workflows/relogio.yml`](../../.github/workflows/relogio.yml).

**Limitation:** Actions `schedule:` **only runs on the default branch (`main`)**.
If the workflow only exists in one working branch, cron **never** fires.

### Ligar

1. Merge `.github/workflows/relogio.yml` into `main` (or copy the file).
2. No GitHub of **your** fork/installation → Settings → Secrets and variables:

| Type | Name | Value |
|------|------|--------|
| Variable | `RELOGIO_LIGADO` | `1` |
| Secret | `RELOGIO_APP_URL` | `https://SEU-DOMINIO` (no slash at the end) |
| Secret | `RELOGIO_SECRET` | the same `INTERNAL_SECRET` as `.env` of your installation |

3. Actions → **clock** → Run workflow (manual test).
4. Wait for schedule `*/5` (GitHub delays; 5–15 min is normal).

```bash
# Via CLI (com permissão de secrets no repo)
gh variable set RELOGIO_LIGADO -R SEU_USER/DeskcommCRM -b 1
gh secret set RELOGIO_APP_URL -R SEU_USER/DeskcommCRM -b "https://SEU-DOMINIO"
gh secret set RELOGIO_SECRET -R SEU_USER/DeskcommCRM -b "$INTERNAL_SECRET"
```

## Option B — cron-job.org (free, every 1 minute)

Better latency than Actions. Free account allows jobs every minute.

1. Crie conta em [https://cron-job.org](https://cron-job.org).
2. Create cronjob:
   - **URL:** `https://SEU-DOMINIO/api/v1/system/relogio/tick`
   - **Schedule:** every 1 minute
   - **Request method:** POST
   - **Header:** `Authorization` = `Bearer <INTERNAL_SECRET>`
3. Enable e rode "Execute now".

O curl equivalente:

```bash
curl -fsS -X POST \
  -H "Authorization: Bearer $INTERNAL_SECRET" \
  "https://SEU-DOMINIO/api/v1/system/relogio/tick"
```

## How to know it's working

In your installation logs, with each hit:

- `POST /api/v1/system/relogio/tick` → 200
- when there is "YES" stuck: `[relogio] follow-up avancou por resposta inbound`

In the follow-up queue, the status changes to **Awaiting response**.

## What the tick does (order)

1. `event-log-drain` — consumes `message.received` (follow-up reactivity)
2. `followup-flow-worker` — applies inbound text + claims enrollments + sends fixed messages
3. `routing-worker`
4. `recover-stuck-messages`

Canonical definition: `lib/relogio/tarefas.ts` + `lib/relogio/executar.ts`.
