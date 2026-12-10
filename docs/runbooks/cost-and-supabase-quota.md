# Runbook — “my Supabase exceeded quota”

For those who run DeskcommCRM on a VPS with Supabase (especially the **free plan**,
whose egress quota is 5 GB/month and the ingested log quota is 1 GB per cycle — §5) and
received a consumption, throttling or charging warning. It also works for those who just want
know **how much the stopped system costs**.

**In this runbook:** [0. Which of the three quotas was exceeded](#0-qual-das-três-cotas-do-plano-grátis-estourou) ·
[Before running](#antes-de-rodar--a-pasta-e-o-psql) ·
[1. Measure before moving](#1-meça-antes-de-mexer) ·
[2. The three intervals](#2-os-três-intervalos-que-governam-o-custo-do-worker) ·
[3. The idle worker](#3-o-que-o-worker-ocioso-custa-hoje) ·
[4. Disco](#4-espaço-em-disco-é-outra-cota-e-ela-não-se-resolve-com-intervalo) ·
[5. Log ingestion](#5-log-ingestion-é-outra-cota--o-aviso-log-ingestion-exceeded) ·
[6. Compute](#6-quando-o-compute-nano-do-plano-grátis-não-basta) ·
[7. If it still doesn't close](#7-se-ainda-não-fechar)

## 0. Which of the three free plan quotas has been exceeded?

The free plan has five ceilings that appear in this runbook, and they look nothing alike when
burst. Three are from
**resource** — 500 MB of bank, 1 GB of storage and 50k MAU ([`docs/SETUP.md:136`](../SETUP.md)) — and two
are **consumptive**: egress (5 GB/month, §3) and ingested log (1 GB per cycle, §5). If the system has stopped and
If you don't know which one it was, start with the table; the following sections measure each.

| quota | what do you see | what appears in the log | where to measure |
|---|---|---|---|
| **Bank, 500 MB** | “Something went wrong” screen on the page that does not address the error; written returns the generic route message | `[leads/attachments] insert falhou` with PostgREST text at `detalhe` | Settings → Usage → Database size |
| **Storage, 1 GB** | upload fails with “Error uploading file.”; After the grace period, the **entire project** responds 402 and login, messages and agent stop together | `[conversations.media] upload failed` / `[leads/attachments] upload falhou` | Settings → Usage → Storage |
| **BAD, 50k** | login refuses with invalid credentials, even with the right password | `auth.login_failed`, field `reason`, in audit | Settings → Usage → Auth |
| **Egress, 5 GB/month** | everything responds 402 until the turn of the cycle | `402` errors on routes, for no reason translated | Settings → Usage → Egress (§3) |
| **Log, 1 GB/cycle** | “Log Ingestion Exceeded” warning via email and on the dashboard; nothing stops at the moment | — (the warning does not exist in the code) | Settings → Usage → Logs Ingest (§5.1) |

The panel number is the official one; the rest of this section just tells you what to look for in it.

### 0.1. Bank — 500 MB

**There is no “bank full” message anywhere in CRM.** There is no branch for disk full
(`53100`) nor for read-only database: the treatment is the generic `if (error)` of each route. O
error arrives raw — the route returns its 500 and sends the PostgREST text to the log. Measured on the way
attachment writing:

- `logger.error("[leads/attachments] insert falhou", { detalhe: insertError?.message, requestId })`
  and `fail("internal_error", "Falha ao registrar anexo no banco de dados.", 500)`, in
  `app/api/v1/leads/[id]/attachments/route.ts:242-245`;
- on a page that reads the database, the unhandled exception rises to the error border and the person sees **“Something wrong”
  wrong”** — `components/feedback/SegmentError.tsx:42`.

After the grace period, the restriction is that of §5.2 — **bank in read-only** and **402** throughout
request —, then the first symptom tends to be a consumption quota, not a bank full error.
And `/api/v1/health` doesn't separate the two: `402` and `429` fall into `resposta_inesperada`, the same reason
from a proxy returning HTML (`app/api/v1/health/route.ts:78-80`, applied to `:238`). The `reason` that
The runbook point is just `projeto_indisponivel` (`:210-216`), which is the compute branch of §6.

Measure in **Settings → Usage → Database size**. To know which table occupies the space, the ranking of §4.

### 0.2. Storage — 1 GB

Storage is the quota that takes down the entire system, and this is measured in the repo itself:
`app/api/v1/cron/media-retention/route.ts:10-13` records that the bucket only grew and that, in a
installation for free, this “turns into a 402 restriction for the entire project — login, messages and agent stop
together (measured on 9/23/2026 with 1.30 GB of orphans).”

Before you get there, the symptom is **upload**:

- `console.error("[conversations.media] upload failed", upErr.message)` and
  `fail("internal_error", "Erro ao subir o arquivo.", 500)` —
  `app/api/v1/conversations/[id]/media/route.ts:121-122`;
- `logger.error("[leads/attachments] upload falhou", { detalhe: uploadError.message })` and
  `fail("internal_error", "Falha ao salvar arquivo no armazenamento.", 500)` —
  `app/api/v1/leads/[id]/attachments/route.ts:220-221`.

Neither distinguishes “the project quota has been exceeded” from “the object is too big”: whoever is in
screen reads the same sentence, and the difference only exists in the log.

**Do not confuse with the cap per object.** Bucket `whatsapp-media` accepts 50 MB per file
(`supabase/baseline.sql:7495`, mirrored in `lib/messaging/media/types.ts:7`); above that the route
returns **413** with its own text (`app/api/v1/leads/[id]/attachments/route.ts:172`) — it is a refusal of the
object, not the quota, and does not affect the rest of the system.

Measure in **Settings → Usage → Storage**. What the repo already deletes on its own is in §0.4.

### 0.3. Auth — 50k BAD

`app/actions/auth/signInWithPassword.ts:76-89`: **any** error by GoTrue becomes `invalid_credentials`
for whoever is on the screen, and the real reason goes to the audit (`auth.login_failed`, field `reason`,
with `error?.message`). There is no branch for MAU quota — if GoTrue starts refusing because of it, the
person reads “invalid email or password” with the right password.

50 thousand active users per month is difficult to achieve in a company installation: treat this line
as a check in the panel (**Settings → Usage → Auth**), not as a first suspicion.

### 0.4. Outputs, in order of cost

| order | exit | what solves | what doesn't solve |
|---|---|---|---|
| 1 | **Clean up** what the repo already prune | bank (§4.1/§4.2) and `whatsapp-media` media (below) | space does not return to the disk immediately (§4.3); does not touch the other buckets |
| 2 | **Upgrade** | the provider's quotas, without touching the installation | not from this repo: price and quotas change at the provider (§6) |
| 3 | **Selfhost** o Supabase | the quota ceases to exist; the cost becomes the VPS | is only documented for **new** installation — migration with data is not step-by-step |

**1. Clean — zero cost, and what exactly comes out.** Cron `data-retention` runs at 04:40
(`docker/scheduler/entrypoint.sh:163`) and prune tables that grow alone; what he erases and the
levers (`JOB_QUEUE_RETENTION_DAYS`, `AUDIT_LOG_RETENTION_DAYS`, the AI telemetry ones) are in
§4.1 and §4.2. For storage there are two crons, and they work in pairs:

- `media-retention`, at 05:20 (`docker/scheduler/entrypoint.sh:167`), queues the message file
  older than `organizations.media_retention_days` — default **365** days, floor **30**
  (`supabase/migrations/20260926200200_0432_poda_de_midia.sql:35`) — and the orphan with a deleted conversation;
  the round queues up to 10 thousand files (`app/api/v1/cron/media-retention/route.ts:39-41`);
- `storage-redaction`, every 5 minutes (`docker/scheduler/entrypoint.sh:65`), drains this queue through
  Storage API.

**The limit of this cleaning:** media pruning only touches the bucket `whatsapp-media`
(`supabase/migrations/20260926200200_0432_poda_de_midia.sql:47`). Product photo, brand logo,
knowledge base and internal note attachment are in other buckets and **do not** go through these crons —
if your 1 GB is made up of them, clearing it doesn't solve it, and the exit is 2 or 3. And `DELETE` returns space
for reuse of Postgres, not for the file system: the panel continues to show the old size
until the new lines fill the holes (§4.3).

**2. Upgrade.** The measured path is in §6 — Compute Nano on the free plan, Micro on the paid plan
and the price example read in the Supabase doc. The bank, storage and MAU quotas for each paid plan are
from the provider, not from this repo: check its pricing page before counting on a number.

**3. Self-host Supabase.** For a **new** installation, the path is the one in the setup guide itself —
`ubuntu-local-installer.sh` goes up Supabase location at Docker (PostgreSQL with `pgvector`, Auth, PostgREST,
Storage and Realtime) — `docs/SETUP.md:11-25`. On VPS, the kit has single-server mode, described in
`.claude/skills/deskcomm-install/references/supabase-local.md`.

For those who **already have data in the Supabase of the cloud**, the file itself tells you to stop: do not run the
`install-single-server.sh` over (he records a new owner and runs the `install.sh`; the local bank
would be born empty), and “the migration (uploading the Supabase isolated location, restoring the backup, copying the
attached files, changing the `.env` keys and reconnecting the CRM with the overlay) there are steps that the
`restore.sh` doesn’t cover it today — **ask for help first**”
(`.claude/skills/deskcomm-install/references/supabase-local.md:116-122`).

`restore.sh` restores attachments when backup brings `storage-*.tgz`
(`hostgator-setup-kit/restore.sh:282-291`), and this tar comes from `backup.sh` of an installation
single-server. Attachments that are in the project's storage in the cloud do not go into it. **There is no migration
automatic in this repository**, and this runbook does not promise one.

**Which one to choose, when 1 wasn't enough.** Data that matters and rush → paid plan: it's the
path that does not stop the system and does not depend on undocumented work. New installation, or data
who can start over, with those who agree to take care of backup and updates themselves → single-server,
which exchanges quota for operation work.

## Before running — the folder and `psql`

Everything below runs **on the VPS, via SSH**, from within the installation folder, and the
`psql` is the one in the container: the VPS installed by the kit does not bring a client from Postgres
on the host. Run this block once in the session and the following commands work
copying and pasting. Why each line is in
[`rodar-sql-na-vps.md`](./rodar-sql-na-vps.md).

```bash
P="$(find /root /opt /home /var/www -maxdepth 4 -name docker-compose.prod.yml 2>/dev/null | head -1)"
if [ -n "$P" ]; then cd "$(dirname "$P")" && pwd; else echo "instalação não encontrada"; fi
psql_vps() { bash -c 'source hostgator-setup-kit/_common.sh && load_env .env && psql_run "$@"' _ "$@"; }
psql_vps -c 'select 1'   # tem de responder 1
```

## 1. Measure before moving

No number in this runbook replaces measuring your installation — your network, the
its volume and adjustments change the account. Run this, don't trust memory:

```bash
# O que o worker está usando AGORA (os dois intervalos que governam o custo):
docker compose -f docker-compose.prod.yml logs worker | grep 'agent-engine pronto' | tail -1

# Quem mais fala com o banco, ordenado por número de chamadas:
psql_vps -c \
  "select calls, rows, left(query, 70) as consulta
     from pg_stat_statements order by calls desc limit 10;"

# Egress real do contêiner, em duas leituras espaçadas (a coluna 2 é bytes recebidos):
docker exec $(docker compose -f docker-compose.prod.yml ps -q worker) cat /proc/net/dev | grep eth0
sleep 120
docker exec $(docker compose -f docker-compose.prod.yml ps -q worker) cat /proc/net/dev | grep eth0
```

On the Supabase panel, the official number is in **Settings → Usage**. It is he who
valid for collection; `/proc/net/dev` measures the container and serves to assign the
origin.

## 2. The three ranges that govern worker cost

They all live in `.env`, are optional, and the worker prints the values in effect in the
line `agent-engine pronto` of the log.

| key | default | what do you do |
|---|---|---|
| `QUEUE_POLL_INTERVAL_MS` | `2000` | **Idle waiting floor.** With the queue empty, this is how long the worker sleeps between one query and the next; with recoil turned on (below), the value doubles with each idle round up to the ceiling. With a scheduled job, he wakes up when due and this value only limits the nap. |
| `QUEUE_IDLE_MAX_INTERVAL_MS` | empty (off) | **Recess ceiling with empty queue.** When turned off, the stopped installation queries the bank on each floor — 3,880 queries in 2h19 (~28/min) measured in issue #3688. With `60000` it drops to ~1/min. Customer message wakes up the queue immediately; the team's response to an AI case and cron-scheduled triggers can wait until the ceiling. |
| `QUEUE_CLAIM_RETRY_INTERVAL_MS` | `250` | Rhythm of *“there was work and I didn’t get it”* — all `QUEUE_MAX_CONCURRENCY` vacancies filled, or another shift rotating for the same contact. |

**Do not go past `QUEUE_POLL_INTERVAL_MS` of 10000.** Idle pool connection times out
in 10 s; above that, each round returns to paying TCP+TLS+startup, and the interval
bigger spends **more** than he saves. The worker warns you at boot if you
cross that line. He also shouldn't come close to `INBOUND_DEBOUNCE_MS`
(8000), otherwise the loop sleeps through the coalescence window.

The recoil ceiling (`QUEUE_IDLE_MAX_INTERVAL_MS`) is **above** 10 s of
purpose and does not fall into the same rule: after a long sleep the round reconnects
(499 B measured against 66 B), but 1 round/min at 499 B is still ~4× cheaper
than 30 rounds/min at 66 B. What's not worth it is shortening the **floor**.

**Invalid value does not drop the worker.** An `.env` with `QUEUE_IDLE_MAX_INTERVAL_MS=60s`
(or the floor with typo) falls into today's behavior — ceiling off / floor 2000 —
and writes a line `[env] ... inválida (...)` to the worker log, instead of
refuse to boot: an installation that does not boot because of a rhythm knob becomes
no service, which is worse than the old rhythm. Ceiling below the floor is stapled
on the floor, with a warning on the line `agent-engine pronto` — query space indentation, never
acelera a fila.

The indentation count is a pure and tested function (`lib/agent-engine/queue/backoff.ts`):
with an empty queue, the wait **doubles** on each pass (2 s, 4 s, 8 s, 16 s, 32 s, ceiling)
and returns to the floor **in the first pass with work** — the floor is the maximum delay
that a new job pays, and that's what `tests/unit/fila-recuo-simulado.test.ts` proves
with dubbed clock.

After editing `.env`:

```bash
docker compose -f docker-compose.prod.yml --env-file .env up -d worker
```

(On a VPS with its own reverse proxy, the `up -d` of the `app` service takes **both**
compose files — see `docs/runbooks/deploy.md`. For `worker` there is no
routing labels, then this line is enough.)

## 3. What does an idle worker cost today?

An installation without any service consults the queue with **one** `select` for
round — not the entire claim transaction. Measured using the Postgres protocol,
with an empty queue: clock consultation costs **54 B** for egress versus **638 B**
of the claim round that existed before issue #258, and is served by the index
partial `idx_job_queue_claim` (Index Only Scan, 1 buffer, 0,010 ms with 50 thousand
rows in table — does not degrade with history).

The worker **is not the only source** of consumption. The `scheduler` container fires the
HTTP crons of the app, and each of them talks to PostgREST; in a stopped installation
this is usually most of what is left. If your number does not close after
adjust the intervals, measure `app` separately before touching anything else.

## 4. Disk space is another quota (and it can't be resolved with intervals)

The free plan also limits the **bank** (500 MB), and `job_queue`, `api_audit_log`
and the tables that the AI writes every turn (§4.2) grow without anyone writing
them on purpose. If you're in a pinch for space rather than traffic, start
measuring — the ranking below tells you which one (if any) is your problem:

```bash
psql_vps -c \
  "select relname, pg_size_pretty(pg_total_relation_size(c.oid)) as tamanho
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
    order by pg_total_relation_size(c.oid) desc limit 10;"
```

### 4.1. Who prune, and when

The cron **`data-retention`** runs once a day (04:40, `docker/scheduler/entrypoint.sh`)
and deletes **in batches** — never in a single DELETE, which would lock the table for time
entire scan. What he deleted in the last round:

```bash
psql_vps -c \
  "select created_at, metadata from api_audit_log
    where action = 'retention.sweep_run' order by created_at desc limit 5;"
```

No line means one of two things, and they are different: either there was no
nothing expired to delete (normal), or cron is not running. To separate:

```bash
docker compose -f docker-compose.prod.yml exec scheduler crontab -l | grep data-retention
docker compose -f docker-compose.prod.yml exec app \
  curl -fsS -H "Authorization: Bearer $INTERNAL_SECRET" \
  http://localhost:3000/api/v1/cron/data-retention
```

`curl`'s answer brings one field `*_tem_resto` per pruned table
(`fila_tem_resto`, `auditoria_tem_resto`, `telemetria_de_ia_tem_resto`,
`ritmo_de_envio_tem_resto`, `copias_enviadas_tem_resto`, `checkpoints_tem_resto`
and the rest). **`true` in either case means that the limit per summon has been reached and there is work left for the round
next** — normal for the first pruning of an old installation, and nothing to do
as well as waiting (or firing the `curl` above a few times).

### 4.2. The levers, and what each one costs

All are optional and live in `.env`; defaults work without editing anything.

| key | default | what do you do |
|---|---|---|
| `JOB_QUEUE_RETENTION_DAYS` | `90` | Age at which a **terminal** job (`done`/`failed`/`dead`) is deleted. Floor of **7** days. |
| `AUDIT_LOG_RETENTION_DAYS` | `1825` (5 years) | Age at which an audit line is purged. **90** day floor. |

What queue pruning **never** touches: job `pending` (job that is yet to come out)
and `running` (with a worker now), whatever the age; and job `dead` whose
notice at the Center is still **open** — this one has an owner, who is the person who still
didn't look. Deleting a job takes along, through FK, the `send_ledger` and
`before_send_traces` from that run: a lead that has not been contacted for more than
retention again receives the warning "I'm a virtual assistant", and the gate LGPD
again demands legal basis in the first touch of prospecting — both err on the side of
side to protect the most.

The tables that the AI writes each turn (migration 0587) have their own lever, in
same cron and with the floor also inside the bank:

| key | default | what do you do |
|---|---|---|
| `AI_TELEMETRY_RETENTION_DAYS` | `400` | `llm_calls`, `metrics`, `skill_activations`, `ai_router_decisions` and the shift dash (`agent_turn_traces`, 9021). Floor of **100** days. |
| `PACING_LEDGER_RETENTION_DAYS` | `2` | `pacing_ledger`. Floor of **2**; the last shipment of each issue never comes out. |
| `OUTBOUND_COPIES_RETENTION_DAYS` | `30` | `outbound_copies`. Floor of **7**; the last ones that anti-repetition compares never come out. |
| `LEAD_CHECKPOINT_RETENTION_DAYS` | `180` | `lead_checkpoints` already overcome. **30** floor; The current member of each service never leaves. |

The shift trace has a [technical reader via API](../specs/leitor-tecnico-do-traco-do-turno.md), restricted to organization managers. It makes the queryable limit explicit and designs error-free message-free receipts. It is a partial delivery: the screen remains at issue #3201; an empty list does not prove that there was a purge.

`event_log` there is no pruning, on purpose: it is the ledger that prevents triggers
time to resend WhatsApp.

The audit floor is not a style suggestion: it lives **inside**
`fn_expurgar_auditoria_vencida`, so not even whoever has the service key can delete it
trail less than 90 days old along this path. The function does not accept organization,
actor, action nor id — just age.

After changing any of them:

```bash
docker compose -f docker-compose.prod.yml --env-file .env up -d app scheduler
```

### 4.3. It went out and the bank didn't shrink

Expected. `DELETE` returns the space for **reuse of Postgres**, not for the
file system — the Supabase panel continues showing the old size until
the new lines occupy the holes. Cron **doesn't** run `VACUUM FULL` from
purpose: it crashes the table and requires twice the size on free disk, and make
That alone in the early hours of the morning at a customer bank is worse than the tight quota. Se
you need the space back NOW and accept the unavailability window
from that table, run for each table that the ranking in §4 pointed to (for example
`job_queue`, `api_audit_log`, `llm_calls`, `metrics`, `pacing_ledger`), one of
each time:

```bash
psql_vps -c "vacuum (full, analyze) public.<tabela>;"
```

How much is dead and has not yet been reused, before deciding:

```bash
psql_vps -c \
  "select relname, n_live_tup, n_dead_tup, last_autovacuum
     from pg_stat_user_tables
    where relname in ('job_queue','api_audit_log','send_ledger','before_send_traces');"
```

## 5. Log ingestion is another quota — the “Log Ingestion Exceeded” warning

If the notice that arrived in the billing email or on the panel banner says **“Log
Ingestion Exceeded”**, the squeeze is neither egress (§3) nor disc (§4): it is the **volume of
log** that Supabase ingested in the cycle. It is the quota that the system overflows
stopped — and which almost no one looks for, because the warning text does not appear in
nowhere in the system.

### 5.1. What the quota is

In the free plan, the quota included is **1 GB of log ingested per cycle**, and the
surplus **is not charged**: the free line in the price table is “Not billed”, and
the path for those who exceed the ceiling is the restriction in §5.2, not the invoice
([*Manage Logs Ingest usage*](https://supabase.com/docs/guides/platform/manage-your-usage/logs-ingest),
read on 11/06/2026).

What counts is what Supabase **inges** from all the project services —
Postgres, API gateway, Auth, Storage, Realtime, Edge Functions — measured in bytes.
It's not what your container writes to `docker logs`. The official number is at
**Settings → Usage**, in the “Logs Ingest” line.

**Billing for this item has not yet started.** The same page warns that there is a
grace period until the beginning of 2027 before the invoice becomes valid, and the dashboard of a
Installation on free shows the same text (“Billing starts after the grace period
ends in early 2027”). In other words: the quota exists and it is this that triggers the warning, but the
surplus today does not become money — and that changes on its own. Check the date on the page
before taking into account the shortage.

### 5.2. What the warning means, and why the second time is worse

The warning doesn't cut anything right away. The path has order, and the order is information:

| step | what happens |
|---|---|
| 1. warning | notification in the organization's billing email; consumption above the quota appears on the usage panel |
| 2. lack | period before any restriction — is the window to correct without falling |
| 3. Fair Use Policy | After the grace period, the restriction comes per service: **project paused**, **bank in read-only**, new projects blocked and **402** for all API requests. Valid for all the organization's projects |

**The second burst has no grace period.** After the grace period ends, the panel
continues to show the warning even if consumption goes back down — it is the
that the organization has already burst. Bursting again, the restriction enters **without** new
lack; the warning only disappears after several cycles below the ceiling. The restriction by
quota falls on its own when the quota is renewed at the beginning of the next cycle (with a
short delay after the turnaround) or on time, if the organization moves to a
pago. ([*Billing FAQ — Fair Use Policy*](https://supabase.com/docs/guides/platform/billing-faq#fair-use-policy),
read on 11/06/2026)

### 5.3. What do you consume

The log grows with the **number of calls**, not the size of the response: each
request that reaches PostgREST, Auth and Realtime becomes an ingested line.
Two project measurements, in different installations:

- **#2235** — a cycle closed with **99 GB versus 1 GB for free**: peak
~15 GB/day between 12 and 17/09 and then **~0.3–0.5 GB/day** on a regular basis, without
no one tampers with the system.
- **#4103** (community report, 01–05/11) — **0.74 GB from 1 GB in five days**,
between ~100 and ~164 MB per day, in a kit installation with a low volume of
  atendimento.

What produces these calls, in the order in which they usually appear:

- **The idle queue.** With `QUEUE_IDLE_MAX_INTERVAL_MS` disabled — the default for
§2 —, the stopped installation queries the bank on each floor: 3,880 queries in 2h19
(~28/min), measured at **#3688**. With `60000`, it drops to ~1/min.
- **Duplicate cron.** The `event-log-drain` was called by the container `scheduler`
(every minute) **and** by the crontab of the host that the kit provisions; in
**#2235**, ~62% of `service_role` calls to PostgREST were from `event_log`.
From #2235 the host line is **watch**: it runs every 15 minutes and only
Triggers drain when container `scheduler` of this installation is not standing
(`hostgator-setup-kit/drain-watchdog.sh`). Healthy installation: ~4 calls per
hour instead of 60, and the redundancy continues to exist for the day the
scheduler crashes. If your number didn't drop, check BOTH entries before
  acusar o worker:

  ```bash
  docker compose -f docker-compose.prod.yml exec scheduler crontab -l | grep event-log-drain   # a linha de 1 min
  crontab -l | grep event-log-drain                                                             # a do host
  ```

A minute line in **host**'s crontab is prior installation to this
  fix: run `update.sh` (it rewrites the line as a watchdog) or change the
hand cadence to `*/15`.
- **Open panel.** Screens with 5 s refetch (update panel, details of the
commitment, response review) call PostgREST and `getUser` in loop: na
**#2235**, ~264 req/min with flaps open vs ~85–91/min with all closed.
Forgotten tab is a call that continues with no one using the system.

### 5.4. What to do — and what not to do

Measure first (§1) and attack the origin that the measurement points to:

- Turn on queue indentation: `QUEUE_IDLE_MAX_INTERVAL_MS=60000` on `.env` and
  `up -d worker` (§2).
- Check the `event-log-drain` in the container and host crontab (§5.3).
- Close dashboard tabs that are open all day — the refetch interval
it's the product's, not `.env`'s.
- Wait **a day or two** and look at the trend in the usage dashboard and Logs
Explorer before concluding: volume varies from day to day, and a reading
Isolated is misleading (it's the same advice as the official doc).

**What doesn't solve it:** adjusting retention or turning `VACUUM` (§4) doesn't change a
log line ingested — it's another quota, and no table shrinks because of it.
It is also not enough to pause the project to “clean up” consumption: pause or delete to
to accumulate, but what has already been ingested in the cycle continues to count until the turn.

## 6. When the free plan's Compute Nano isn't enough

The symptom is not slowness, it is unavailability: the project is down **without anyone using it**, every call to
`/rest/v1` responds `522` or `503 PGRST002`, and `/api/v1/health` says `supabase: down` with
`reason: projeto_indisponivel`.

**What was measured, and in how many installations.** One installation, on 10/29, on Compute Nano (0.5 GB): ~6 h down,
which only came back with *Restart project*. The schema had 213 tables, 584 functions, 684 policies, 759 indexes and 222
triggers; PostgREST schema cache introspection takes ~722 ms with healthy database, versus `statement_timeout`
of 8 s from paper `authenticator`. In that installation, the Nano went into swap, exhausted the *Disk IO Budget*, and this
query went through the roof: the cache was lost and PostgREST was in a loop. **It is not measured** if the Nano fails like this
on every installation: the free plan remains the documented installation path.

**If it happens to you:** *Restart project* returns the service. If it stops again, raise the compute to
**Micro (1 GB)** is the next step to test: it gives double the memory for introspection. **It is not expected to resolve:**
in the measured installation (29/10), the person who returned the service was *Restart project*. Before switching, confirm that it is this branch and not the
gateway replay: `postgrest-replay-do-gateway.md` ("Other branch: out of memory/IO" section) and
`supabase-compute-insuficiente-free.md`.

**Micro only exists in a paid plan, and subscribing does not change the compute.** The free plan runs Nano and Micro is part of the plans
paid, so this step involves two acts: subscribing to a paid plan and then changing the project's compute. The project that came
The free option can continue on the Nano (0.5 GB) within the paid plan, charged at the Micro price, until you switch. THE
Supabase does not change alone because the change causes a drop, generally less than 2 minutes according to the doc
([*Compute and Disk*](https://supabase.com/docs/guides/platform/compute-and-disk)).

The plan and the $10/month in compute credits are for the organization, not each project: the credit covers one project in the
Micro, and each additional project adds to its compute. **Example read in the official doc on 11/05/2026**, not budget: Pro
US$25/month + Micro US$0.01344/h (~US$10/month) − US$10 credit ≈ **US$25/month** with one project; with two projects
on Micro, ≈ **US$35/month**. Price and credit change; check the values and what the credit covers in
<https://supabase.com/docs/guides/platform/manage-your-usage/compute> before changing the compute.

## 7. If it still doesn't close

Open an issue with: the output of the three commands from section 1, the time window that
they cover, and Supabase's **Usage** panel in the same period. Measurement without
declared window does not compare — it was the only gap that issue #258 left in
open.
