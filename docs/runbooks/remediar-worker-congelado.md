# Runbook — the frozen worker: diagnosis and remediation

> ## Test status: **U6-b PERFORMED on 2026-08-13, with a caveat that changes the procedure**
>
> The test ran on a real VPS, with legacy state **reproduced** (not simulated): clone
> no commit `ee520110` of 2026-07-31 — the same one where the worker was `build:`-only —,
> baseline from that time applied, and the stack raised by `docker compose up -d`, which
> built the worker on the machine, as happens when installing a client.
>
> **What happened:** the worker migrated from the local image (`2174fb4f`) to the published one
> (`ghcr.io/…/deskcomm-worker`, `revision=31096584…`); the three images were pinned
> in the same version; the volume of WAHA, the operator customization on `.env` and the bank
> survived (69 → 73 tables, the expected migration).
>
> **The caveat, and it's the reason this warning remains here:** the **first** run
> do `update.sh` did NOT fix the worker. The one who executes the transition is the `update.sh` who
> is on the client's disk — the old one — and he only knows how to record `APP_IMAGE`. The worker falls
> in the default of the new compose, and as long as the channel `stable` does not exist in the registry this
> default does not resolve. Only the **second** execution, with the new kit on disc, pinned the
> three and changed the image. See §5.0.
>
> **Not covered by the essay** — and the scope of this sentence matters, because she already lied without
> ele: in **tests**, the app did not go up against a real Supabase (they used a Postgres in
> container as `SUPABASE_DB_URL`), so auth, storage and PostgREST were not exercised,
> and the WhatsApp session was represented by a marker file on the volume.
>
> **The actual execution covered both** — it's in §P4 of this same document, 340 lines below:
> the remediation ran in the project's production, against the real Supabase
> (`/api/v1/health` → `1.3.0, healthy`, `supabase: ok`) and with the truly paired session on the
> volume (48,607 files, `waha: ok`). Without the word "essay", this warning — which is the first
> thing that any reader sees — it declared exactly what the document proves unproven
> later, and it would have made someone repeat work already done.

---

## 1. What happened

The `worker` service — the process that makes the AI agent serve 24/7 — did not have `image:`
at `docker-compose.prod.yml`, just `build:`. Two consequences of Docker Compose, both
measurements:

- `docker compose pull` **skip** build-only service (`"Skipped - No image to be pulled"`);
- `docker compose up -d` **without `--build`** recreates the container over the image that already exists.

Resultado: the worker was compiled on the VPS on the day of installation and **none `update.sh`
never rebuilt it**. The app, the bank and everything else updated normally; just the
agent stood still.

**Not theory.** Measured at the project production facility on 2026-08-13:

| service | image | created |
|---|---|---|
| app | `ghcr.io/melgarafael/deskcommcrm:1.2.1` (registry) | 2026-08-12 |
| worker | `deskcommcrm-worker` (local, without OCI labels) | **2026-07-31** |

The worker container had been **restarted that same day** and continued to run at
image from 07/31 — restart does not rebuild.

## 2. Impact — what the customer missed

Between the date of the worker image and the installed version of the app, **9 commits and 399 lines**
at `workers/` they never arrived. Translated into what it feels like in the operation:

| What the customer perceives | What was behind | Fixed in |
|---|---|---|
| **The agent responds twice to the same message** | two runtimes consumed the same dispatch event | `#129`, 2026-08-06 |
| **Audio and image that the client sends do not become content** — the AI responds as if nothing had arrived | the media was only derived from one of the channels | 2026-08-11 |
| **The agent leaks internal data in the conversation** (system URL, ID, CRM jargon) | there was no separation between those who speak and those who execute | `#181`, 2026-08-07 — measured leakage dropped from 3-in-10 to 1-in-10 shifts |
| **Sentiment classified wrong, no visible error** | classification failed due to truncation and remained silent | 2026-08-01 |
| **Response attributed to the wrong channel in history** | `sent_via` invalid | `#126`, 2026-08-04 |

**What DID NOT happen:** No data was lost or corrupted. Conversations, contacts,
leads, media in storage and the paired session of WhatsApp are the state of the bank and volumes
— the frozen worker stopped *improving*, not working. An affected installation
answered all the time; met with the agent two months ago.

## 3. Diagnosis — before any repairs

Read-only, safe in production, no clone required:

```bash
curl -fsSL https://raw.githubusercontent.com/melgarafael/DeskcommCRM/main/hostgator-setup-kit/diagnostico.sh | bash
```

Or, if the operator already has the project on disk:

```bash
cd /caminho/do/projeto && bash hostgator-setup-kit/diagnostico.sh
```

Exit codes: `0` not affected · `1` affected · `2` inconclusive (Docker stopped, stack
on the floor, installation not found).

**Why don't you just look at `/api/v1/health`:** for the version that fixes this, it reads
`npm_package_version`, which is `undefined` under `CMD ["node","server.js"]`. All installation
responds `0.1.0` — affected or not. It was measured in production.

---

## 4. The two routes

### Rota A — Completa: `update.sh` (**recomendada**)

Takes the installation to the entire new version: app, worker and scheduler pinned to the same
version, `.env` with new keys, `baseline.sql` re-applied, backup before.

```bash
cd /caminho/do/projeto
bash hostgator-setup-kit/update.sh
```

### Route B — Surgical: only the worker starts pulling published images

Minimum blast radius — doesn't touch the bank, doesn't change the app, doesn't re-apply the baseline.

```bash
cd /caminho/do/projeto
# 1. anote o estado atual, para poder voltar
docker compose -f docker-compose.prod.yml ps --format '{{.Service}}|{{.Image}}' > /root/estado-antes.txt
# 2. aponte SÓ o worker para a imagem publicada da versão que o app já roda
grep '^APP_IMAGE=' .env            # → confirme a versão, ex.: …deskcommcrm:1.2.1
printf 'WORKER_IMAGE=ghcr.io/melgarafael/deskcomm-worker:<a-mesma-versão>\n' >> .env
printf 'WORKER_PULL_POLICY=missing\n' >> .env
# 3. recrie apenas o worker
docker compose -f docker-compose.prod.yml up -d --no-deps worker
```

> On a VPS with its own reverse proxy, **all** `docker compose` also takes
> `-f docker-compose.traefik.yml`. Omit recreates the container without the routing labels
> and the entire domain responds 404, with the container `healthy`.

### Which one to use, and why

**I recommend Route A.** B seems safer because it involves less, and that appearance is
precisely the risk: it leaves the worker in a new version and the **bank** in the old version.
The worker is the consumer of `ai_agent.dispatch_requested` and writes to tables that
recent migrations have changed — pairing new code with old schema is the combination that
Neither the IC nor the test covers it, because it is not a state that the product produces on its own.

Route A is longer and is the path that `update.sh` already takes in every update:
database backup before, `baseline.sql` idempotent, healthcheck at the end, and rollback
automatically from the app if it doesn't come back.

**B has a legitimate use:** when `update.sh` cannot run now — window
closed maintenance, or the operator wants to separate the agent repair from the general update.
In this case, choose the worker tag **same as the app** (`grep APP_IMAGE .env`), never the
younger. It's what keeps code and schema in the same pair.

---

## 5. Step by step — Route A

Each step brings the rollback to the side. `[ENSAIADO]` was run on U6-b from 2026-08-13;
`[NÃO VERIFICADO]` remains unproven.

### 5.0. Read this first: **run twice, and the ratio changed**

Two measurements, in different trials, and the outcome is not the same — hence the instruction
It applies in both cases, but the reason depends on whether or not there is a release published.

**U6-b (2026-08-13, before channel `stable` existed).** The first run **did not switch
the worker**. The one who conducts the transition is the `update.sh` that is on the client's disk — the old one —
and he only knows how to record `APP_IMAGE`; the worker falls into the new compose default, `:stable`, which
At that moment it didn't resolve:

```
dc pull → Error: ghcr.io/…/deskcomm-worker:stable: not found
worker  → antes 2174fb4f · depois 2174fb4f   (NÃO mudou)
```

**U6-c (2026-08-13, already with v1.3.0 and `stable` published).** The first run **switched
the worker**, and the digest matches the release:

```
worker → antes deskcomm-u6c-worker (local, 7f53521f)
         depois ghcr.io/…/deskcomm-worker:stable
         sha256:3fe292cad2bd…  revision=9bd59e93  version=1.3.0
```

**But she left the worker WITHOUT PIN**, and this is what keeps the second execution mandatory:

```
.env depois da 1ª execução:
  APP_IMAGE=ghcr.io/melgarafael/deskcommcrm:1.3.0     ← pinado
  WORKER_IMAGE                                        ← AUSENTE
```

The app stays in one version and the worker is **following a mobile channel**. In the next release the
`stable` moves, and any `up -d` — with `pull_policy: always`, which is the default for tag
mobile — would take the worker to the new version while the app remains on the old one. It's a mix
of versions that happens **alone**, and that is exactly what invariant 3 of the doctrine exists
to prevent.

The second execution, with the new kit on disk, calls `gravar_imagens` and pins the three on the
same version. Measured: `APP_IMAGE`, `WORKER_IMAGE` and `SCHEDULER_IMAGE` in `1.3.0`, with
`pull_policy: missing`.

**Practical consequences:**

1. **Run `update.sh` twice** on a legacy installation — every time. With a published release, the
the first brings the worker and the second the pin; without release, the first brings nothing and the
second does both.
2. **Starting with the NEXT release, the agent completes part of this alone — in up to 5 minutes.**
`agent.sh` (host cron) is the only one that runs after the 1st execution with the new kit in
disk, and it fills in the missing key using **the version the container already has
running** — pure freezing, nothing changes behavior now.

   > **Don't count on it today, and this line already lied.** It said *"since 1.3.0"*. THE
   > `completar_pin_ausente` joined `81b3bd5d` (2026-08-14), **later** than v1.3.0
   > (2026-08-13), and v1.3.0 remains the latest tag:
   >
   > ```console
   > $ git show v1.3.0:hostgator-setup-kit/_common.sh | grep -c completar_pin_ausente
   > 0
   > ```
   >
   > In other words: **no existing installation has this behavior.** Whoever answered a
   > customer reading the previous version of this line would say "wait five minutes and it will be resolved",
   > and nothing would happen — forever. The error is the same as this runbook documents elsewhere
   > place: **I proved my presence at `main` and confirmed my behavior in the published version.** The kit
   > that runs on the VPS is the one from the tag (`update.sh` does `git checkout "$TARGET_TAG"`), not the one from
   > `main`. Check before promising: `git show <tag>:hostgator-setup-kit/_common.sh`.

**What it never does:** overwrite a value that already exists in `.env`. Missing key is
omission of the old script; The key present is the decision of whoever operates, including the decision to follow
a mobile channel on purpose. Tested with real cron on a VPS: a `.env` with `:stable`
handwritten leaves the cycle intact.

This **does not eliminate the need for a second execution** — the agent freezes what is running; the
second run aligns the three images in the release version.

3. **Check with `diagnostico.sh` between one another.** He answers the first question
("is the worker published?") and, when `.env` does not fix the version, it says so in the output.
4. **The release must exist before the park can be updated.** It is the difference between the two
tests above, and is the reason for the order of the [activation runbook](ativar-packaging.md)
be a precondition, not bureaucracy.

### A1. Diagnose and record the before `[ENSAIADO]`

```bash
cd /caminho/do/projeto
bash hostgator-setup-kit/diagnostico.sh | tee /root/antes-remediacao.txt
docker compose -f docker-compose.prod.yml ps --format '{{.Service}}|{{.Image}}' >> /root/antes-remediacao.txt
cp .env /root/.env.antes-remediacao        # o .env tem segredos: chmod 600
chmod 600 /root/.env.antes-remediacao
```

**Rollback:** nothing to undo — just read and copy.

### A2. Confirm there is disk space `[NÃO VERIFICADO]`

The update downloads three new images without deleting the old ones, and dumps the database.

```bash
df -h / | tail -1
docker system df
```

**If space is missing:** `docker image prune -a` removes images **without container using**.
Don't use `docker system prune --volumes` — it deletes volumes, and that's where the session lives
paired with WhatsApp.

### A3. Run update `[ENSAIADO — ver §5.0: pode exigir duas execuções]`

```bash
bash hostgator-setup-kit/update.sh
```

What it does, in order (read from the script, not rehearsed end to end): installs the cron
update agent → **bank backup** → `git checkout` of the tag → re-apply the
`baseline.sql` → save the three images on `.env` → `dc pull` → `dc up -d` → wait for the app
stay healthy.

**Rollback:** if the app doesn't roll back, the script exits with code 1 and **doesn't** roll back on its own
when executed by hand (automatic rollback exists at `agent.sh`, the button path at
screen). Manual:

```bash
cp /root/.env.antes-remediacao .env
docker compose -f docker-compose.prod.yml up -d
```

The bank **doesn't** return this, and `restore.sh` also doesn't return it over the bank in use:
it only restores to an empty database and, to a database with system tables, without changing anything
(#2120). Save the dump that A3 generated and ask for help.

### A4. Verify that the worker actually changed `[ENSAIADO]`

```bash
bash hostgator-setup-kit/diagnostico.sh          # esperado: exit 0, "NÃO está afetada"
curl -s localhost:3000/api/v1/health | grep -o '"version":"[^"]*"'
grep -E '^(APP|WORKER|SCHEDULER)_IMAGE=' .env    # as três na MESMA versão
```

### A5. Check that nothing was lost `[ENSAIADO em parte — ver a tabela]`

What needs to be intact, and what accounts for each one:

| What | How to check | Where do you live |
|---|---|---|
| Paired WhatsApp session | the connection continues `WORKING` on the Connections screen, **without asking for a QR again** | volume `waha-data` |
| Media received | an old conversation still opens audio/image | SupabaseStorage |
| Conversations, contacts, leads | counts the same as before | bank (Supabase) |
| HTTPS Certificate | domain responds 200 (public homepage) without certificate warning | Caddy volume |
| Operator customizations in `.env` | `diff /root/.env.antes-remediacao .env` shows **only** image keys | `.env` |

`update.sh` moves exactly three keys from `.env` (`APP_IMAGE`, `APP_PULL_POLICY` and
— since this version — those of the worker and the scheduler) and preserves the rest, including what the
operator added by hand. **The `diff` of the A5 is what proves this, and is one of the things that the
U6-b needs to confirm.**

---

## 6. Essay Evidence (U6-b, 2026-08-13)

**Environment.** Real VPS, in an isolated directory (`deskcomm-ensaio`, own compose project,
without publishing ports), side by side with a production facility that was **untouched** —
confirmed before and after: 7 containers, same uptime, Caddy responding 308.

**Legacy state reproduced, not simulated.** Clone into commit `ee520110` (2026-07-31), the
even though `docker-compose.prod.yml` had the worker `build:`-only; `baseline.sql`
from that time applied (69 tables); `docker compose up -d` built the worker in
machine — image `deskcomm-ensaio-worker` (`2174fb4f`), **without OCI labels**, different from
image of the production, proving that it was built there and not reused.

**Symptom confirmed before fix:** `diagnostico.sh` → exit 1, "IS affected".

| Verification | Before | After | |
|---|---|---|---|
| worker image | `deskcomm-ensaio-worker` (`2174fb4f`, no labels) | `ghcr.io/…/deskcomm-worker:docs-doutrina-packaging` (`2082c65e`, `revision=31096584…`) | ✅ |
| `.env` — the three images | only `APP_IMAGE` | all three in the same version, `pull_policy: missing` | ✅ |
| marcador no volume `waha-data` | presente | **presente** | ✅ |
| operator customization in `.env` | gift | **gift** | ✅ |
| tables in the bank | 69 | 73 (the expected migration) | ✅ |
| `diagnostico.sh` | exit 1 (affected) | **exit 0 (not affected)** | ✅ |

**Which required two runs:** see §5.0. The first one didn't change the worker.

### Rollback has a side effect, and it has been measured

Restoring the previous `.env` (without `WORKER_IMAGE`) and moving up **does not return the exact state**.
The compose on disk is already the new one, so the worker returns to the default `:stable`; like `stable`
didn't exist, Compose **built it locally and tagged the image as
`ghcr.io/melgarafael/deskcomm-worker:stable`**.

The result is a local image **named registry** — which appears published and is not:

```
revision: []                                          ← vazio: não veio do CI
source:   [https://github.com/melgarafael/DeskcommCRM] ← veio do LABEL do Dockerfile
está no registry de verdade? NAO
```

`diagnostico.sh` detected correctly (exit 1). It's worth noting why: this is
exactly the case that a detector sabotage had invented — local image
reworked — and that his first version, deciding on the **name** of the image, left
to spend. The case appeared alone, in real life, produced by the rollback itself.

**Therefore:** after a rollback, run `diagnostico.sh`. Returning `.env` undoes the
pinout, not the state of the image.

### U6-c — o reensaio, com a v1.3.0 publicada (2026-08-13)

Same isolated design, same legacy commit (`ee520110`), state produced by `up -d`. THE
difference: the channel `stable` came into existence. **A single run** of the old `update.sh`:

| Question | Measured answer |
|---|---|
| Did the worker change in a single execution? | **Yes.** `deskcomm-u6c-worker` (local, `7f53521f`) → `ghcr.io/…/deskcomm-worker:stable`, `sha256:3fe292cad2bd…`, `revision=9bd59e93`, `version=1.3.0` — the digest matches the release |
| Was `.env` pinned? | **No.** `APP_IMAGE=…:1.3.0`, and `WORKER_IMAGE` **missing** — worker follows the mobile channel |
| `diagnostico.sh` | **exit 0** (not affected), with the note that `.env` does not yet fix the version |
| Does rollback produce a local image disguised as a registry? | **No.** With `stable` existing, Compose pulls instead of builds — U6-b side effect is gone |
| Was nothing lost? | volume marker WAHA, customization of `.env` and bank (96 → 102 tables) intact |

**The finding:** remediation in one execution **violates invariant 3** — leaves the worker in a tag
mobile. See §5.0.

**A method correction that U6-c required:** the first attempt of this test was
invalidated due to a defect in the environment, not the product. The baseline requires the schemas `auth`,
`storage` and `extensions`, which a pure Postgres does not have, and the `update.sh` aborted in them. O
rehearsal started using the same *prelude* of stubs that `scripts/test-db.sh` applies in the job
`invariants` — with it, the baseline of the time applies with `ON_ERROR_STOP=1` and **zero errors**
(96 tables). Without this correction, the test would be measuring the environment itself.

### P4 — the actual execution, in project production (2026-08-13)

First application in a real installation, with real data. **The production reproduced the
U6-c accurately** — the assay predicted the field, which is what gives the assay its value.

| | before | after the 1st | after the 2nd |
|---|---|---|---|
| worker | `deskcommcrm-worker` local, `fb42e47c`, de **31/07** | `deskcomm-worker:stable` `3fe292cad2bd` `version=1.3.0` | `deskcomm-worker:1.3.0` |
| `.env` | without `WORKER_IMAGE` | still **no pin** (as U6-c predicted) | the three in `1.3.0`, `pull_policy: missing` |
| `/api/v1/health` | `0.1.0` | — | **`1.3.0`, healthy** |
| detector | exit 1 | exit 0 + mobile tag warning | **exit 0, without reservation** |

**Nothing was lost, measured item by item:** volume WAHA with **48,607 files** before and after,
`noweb` session present, 4 volumes intact, **no** `.env` keys missing (39 → 43: at 4
new are the image ones). From outside the VPS: `HTTP 307`, and health with `supabase: ok`,
`redis: ok`, `waha: ok`.

**The code arrived** — proof by hash, not by date. The files that the 9 commits touched, in
image that production runs, have identical SHA-256 to the `v1.3.0` tag:

```
ai-response-worker.ts    0c097cc60fd98196   (tag e imagem)
ai-sentiment-worker.ts   824e7e276a1369f6
media-derive-worker.ts   3b84df05e71847e1
agent-worker/main.ts     255c9934f84cddaa
```

Backup preceded everything and was checked before any writing: 11 MB dump, `gunzip -t`
complete, 69,523 lines, 145 `CREATE TABLE`, plus the `.tgz` of the WhatsApp sessions.

#### What the actual execution taught that the rehearsal hadn't shown

**The WAHA pin does not reach legacy installation.** The park's `.env` has
`WAHA_IMAGE='devlikeapro/waha'` — no tag, recorded by the old install —, and `.env` wins the
compose default. `update.sh` doesn't rewrite this key, so remediation leaves WAHA
seguindo `:latest`:

```
compose (default): ${WAHA_IMAGE:-devlikeapro/waha:latest-2026.7.2}
.env do cliente:   WAHA_IMAGE='devlikeapro/waha'
em uso:            devlikeapro/waha          ← sem tag
```

It's the same defect pattern that `install.sh` already had — `.env` beating compose — only
now on the side of those who have already installed it. Consequence: every `dc pull` the installation receives any
version that the upstream has published, without anyone having tested it, which invariant 4 prohibits.

**Not fixed yet — but the reason I wrote here was wrong, and the measurement knocked it out.**

The previous version of this paragraph said that rewriting `WAHA_IMAGE` in someone else's `.env` *"changes the
version of WhatsApp from a production installation"*. **No swap.** Measured on 2026-08-14, direct
in the registry:

```
devlikeapro/waha:latest          → sha256:65e593e30bb702f891550b9da5d65e9e0eff8a926f5451fac6a582db84d3a323
devlikeapro/waha:latest-2026.7.2 → sha256:65e593e30bb702f891550b9da5d65e9e0eff8a926f5451fac6a582db84d3a323
```

Both tags point to the **same image**. Applying the pin today doesn't change a byte of what runs —
and that's why the `dc pull` of the two remediation runs didn't change anything: the upstream didn't
moved `latest` since 2026-07-29. It was **calendar luck, not drawing**. On the day that the
devlikeapro publish, the next `update.sh` of any legacy installation switches the version of
WhatsApp without anyone asking — because `dc pull` without argument includes `waha`.

The real cost of applying the pin is different, and is also measured: changing the **string** of the image changes
the `config-hash` of the service, then the `up -d` **recreates the container** even with identical digest.

```console
$ WAHA_IMAGE=devlikeapro/waha            docker compose -f docker-compose.prod.yml config --hash=waha
waha dfdaf2554bc01862779862967927d5701fbcdf3642529e9dd46269cd336b1e0d
$ WAHA_IMAGE=devlikeapro/waha:latest-2026.7.2 docker compose … --hash=waha
waha d81a5132fc863c838147bbebddc9d7166aac570285ef6197dc35ef8c51cc3349
```

A restart of WhatsApp, not a version change. **NOT MEASURED:** if a paired session returns
`WORKING` after this restart — the volume survives (proven here), the session was not exercised.

It remains unrepaired because the decision belongs to whoever operates and the window is still open; the
framework and options are in the residue issue.

### What these essays did NOT cover

- **Supabase real.** The `SUPABASE_DB_URL` pointed to a containerized Postgres
(`pgvector/pgvector:pg17`, same as CI). `baseline.sql` was really exercised;
auth, storage and PostgREST do not.
- **Really paired WhatsApp session.** Was represented by a marker file
inside volume `waha-data`. Proves that the volume survives the cycle; does not prove that a
paired session continues `WORKING`.
- **`install.sh` of the end-to-end epoch.** It requires a Supabase project (bootstrap of
owner via the Admin API). The legacy state was produced by `docker compose up -d` — which
is literally the line that step 9 of `install.sh` executes, and is the one that produces the worker
built locally.
- **A real release.** The essay used a local tag (`vdocs-doutrina-packaging`)
pointing to the already published images of the branch. It was the artifice that allowed us to rehearse
the full path before release — which is why the `stable` scenario
  inexistente apareceu.

## 7. Operator decision — always

Nothing here runs alone. There is no automatic or compulsory update: the
screen refresh only acts when someone clicks "Update now", and `update.sh` only
runs when someone runs it.

An affected facility **is working** — answers, responds, records. What she doesn't
have are the corrections from the last two months in the agent. Who chooses the moment to close
That distance is whoever operates the server.
