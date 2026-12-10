# evidence/channels/ — channel seam evidence (WhatsApp Official API)

Index of artifacts from branch `feat/canais-oficial`. Plan:
`docs/superpowers/plans/2026-07-27-channels-seam-fases-0-2.md` · Registration:
`HANDOFF-canais-oficial.md`.

**This folder is versioned on purpose.** Task 0 saved everything to
`.superpowers/evidence/`, which `.gitignore` ignores (lines 84 and 92) — the proof existed
on the disk of a single machine, and no clone received it. `evidence/` in the root is the convention
version of the repo (this is where the CRM Vivo waves record), and it keeps
`tests/unit/evidencia-citada.test.ts` only knows how to charge file citations that `git`
delivery. Proof outside `git` is an affirmation, not support.

---

## `baseline/` — the "before" photo (Task 0, SHA `4536ab1`)

The benchmark against which **every** subsequent task compares. Nothing here is regenerable
with fidelity: screenshots depend on live data, build and server in that
moment. Treat as **historical evidence** (see `evidence/README.md`) — overwrite
destroys the only copy.

### Screenshots — the journey WAHA experienced through the screen

| Archive | What proves |
|---|---|
| `evidence/channels/baseline/01-login.png` | login with real account (`.e2e-creds.json`), MFA TOTP included |
| `evidence/channels/baseline/02-qr.png` | connect WhatsApp screen with WAHA QR rendered |
| `evidence/channels/baseline/03-inbox.png` | inbox loaded with real conversation |
| `evidence/channels/baseline/04-texto-enviado.png` | text message sent **via inbox** (not via API) |
| `evidence/channels/baseline/05-audio-enviado.png` | audio sent by inbox — the multimodal path before the seam |
| `evidence/channels/baseline/06-followup.png` | follow-up scheduled via screen |
| `evidence/channels/baseline/07-radar.png` | Risk Radar loaded with the cooled request |

Re-generate (points to ANOTHER folder — never to `baseline/`):

```bash
CANAIS_EVIDENCE_DIR=evidence/channels/task4 \
  pnpm exec playwright test --config tests/journeys/playwright.config.ts
```

Prerequisites: Supabase location with `supabase/baseline.sql` applied, WAHA on 3030,
`next build` + `next start` in the air, `.e2e-creds.json` seeded. Full recipe in the section
"Recipe from the environment" by `HANDOFF-canais-oficial.md`.

### `gates.csv` — the `before_send` chain of a REAL AI turn

8 gates + header, all `pass`, in the order `stop → lgpd → pacing → spinning → promise →
semantic_promise → case_promise → disclosure`. **This sequence cannot change** in
Phases 0–2 — this is the toughest test of the plan.

Leaves `before_send_traces.trace` (array `jsonb`), which is only written in agent shift
(requires `job_id` of `job_queue`) — manual sending via inbox does not record anything. Provoke a
turno: `npx tsx scripts/provoke-agent-turn.ts`. Re-gerar o CSV:

```bash
psql "$DATABASE_URL" -c "\copy (select e->>'gate' as gate, e->>'verdict' as verdict, coalesce(e->>'code','') as code from before_send_traces t, jsonb_array_elements(t.trace) e order by t.created_at, (e->>'gate')) to 'evidence/channels/<task>/gates.csv' csv header"
```

### `unit.txt` — the unitary suite

`pnpm run test:unit` → **1038 passed / 136 files · exit 0**. It's green, and that's the
ruler: any red from here is regression of Tasks 1–7, with no known constant
to discount.

The Task 0 recording was 1035✓/1✗ — the red was the plan itself citing proof by
pure name (Handoff caveat 1). Once the quote was fixed, this file was rewritten: a
A ruler that incorporates a defect that has already been corrected measures incorrectly.

### `e2e.txt` / `e2e-paralelo.txt` — the e2e suite, two different rulers

- `e2e.txt` — execution **in series** (`--workers=1`). It's the regression ruler: without
competition over shared fixtures, a failure here is a candidate for a real defect.
- `e2e-paralelo.txt` — the original execution with **5 workers**, maintained only for the
series × parallel comparison. Test that only fails here is a candidate for flake
competition, not defect.

Comparing the two lists is what separates flake from defect. Neither is green — the
classification is at `HANDOFF-canais-oficial.md`, Caveat 3.

```bash
set -o pipefail
E2E_PORT=3007 pnpm exec playwright test --workers=1 2>&1 | tee evidence/channels/baseline/e2e.txt
echo "exit=$?" >> evidence/channels/baseline/e2e.txt
```

`$?` is only valid with `pipefail` on (otherwise it is the exit of `tee`). And **don't** exchange for
`${PIPESTATUS[0]}`: it is a bash variable, and in zsh it expands to empty — the record exits
`exit=` and no one notices.

`E2E_PORT` is mandatory if 3001 is occupied by another worktree: the config uses
`reuseExistingServer: false` on purpose (reusing someone else's server tests the wrong build) and
aborts the entire suite instead of running against another session's process.

---

## `task1/` — the journey re-lived after `banRisk` (Task 1)

Same 7 stops, same instrument, new build served on the 3007. Exists for a question
just: **did the string change?** Measured response — `diff evidence/channels/baseline/gates.csv
evidence/channels/task1/gates.csv` sai **vazio** (exit 0).

| Archive | Which proves, now with `banRisk` in the engine |
|---|---|
| `evidence/channels/task1/01-login.png` | login + MFA keep logging into real account |
| `evidence/channels/task1/02-qr.png` | conectar WhatsApp segue renderizando o QR do WAHA |
| `evidence/channels/task1/03-inbox.png` | inbox carrega as conversas do tenant |
| `evidence/channels/task1/04-texto-enviado.png` | text sent via inbox — the sending path did not regress |
| `evidence/channels/task1/05-audio-enviado.png` | audio sent by inbox — multimodal intact |
| `evidence/channels/task1/06-followup.png` | follow-up scheduled via screen |
| `evidence/channels/task1/07-radar.png` | Radar de Risco carregado (**byte-a-byte igual** ao da baseline) |

The screenshots are **not** byte-for-byte the same as the baseline and they shouldn't be: the journey
runs on the same database and adds data (the conversation has the text and audio of the execution
previous, and the "Remind" button became "Active reminder" because the baseline follow-up
still alive). Only `evidence/channels/task1/07-radar.png` came out identical in bytes. What if
Compare here is interface layout and state, not hash.

**`gates.csv`'s query gained scope** — `before_send_traces` is cumulative, and the version
without filter it would add the shifts of all tasks into a single diff:

```bash
psql "$DATABASE_URL" -c "\copy (select e->>'gate' as gate, e->>'verdict' as verdict, coalesce(e->>'code','') as code from before_send_traces t, jsonb_array_elements(t.trace) e where t.created_at = (select max(created_at) from before_send_traces) order by t.created_at, (e->>'gate')) to 'evidence/channels/<task>/gates.csv' csv header"
```

One shift versus one shift — which is the scope in which the baseline was recorded.

---

## `task4/` — the journey with the handler talking to `ChannelAdapter` (Task 4e)

Tasks 4b/4c/4d switched direct calls to WAHA to `app/api/v1/messages/_handler.ts`
by `adapter.*`. Until now, none of this had come out of `vitest`. This folder is proof
screen, served by a build **made after** the three refactor commits (`BUILD_ID`
`4W3v83yHSysyCUIj3YQLD`, generated 15:20; the last refactor commit is 15:12 — the
process that was in 3007 served a build of 13:16, before everything, and was taken down).

| Archive | Which proves, now with the handler behind the seam |
|---|---|
| `evidence/channels/task4/01-login.png` | login + MFA entram na conta real |
| `evidence/channels/task4/02-qr.png` | Connections continues to show the real state of the session WAHA |
| `evidence/channels/task4/03-inbox.png` | inbox carrega as conversas do tenant |
| `evidence/channels/task4/04-texto-enviado.png` | text sent via inbox — same outcome as baseline (`Falhou`, seed contact without phone) |
| `evidence/channels/task4/05-audio-enviado.png` | audio sent via inbox — the media branch of `adapter.send` |
| `evidence/channels/task4/06-followup.png` | follow-up scheduled via screen |
| `evidence/channels/task4/07-radar.png` | Radar de Risco carregado |
| `evidence/channels/task4/08-envio-real.png` | **what was missing:** manual sending via inbox that goes through the entire `adapter.send` and reaches WAHA — bubble with ✓, not `Falhou` |
| `evidence/channels/task4/gates.csv` | the chain `before_send` of a REAL AI turn, **identical** to that of the baseline (`diff` empty, exit 0) |

### Why `08` exists — `gates.csv` doesn't cover what 4d refactored

The `gates.csv` proves the AI turn chain. The **manual** inbox path (what Task 4d
moved) never reached `adapter.send` in this database: the radar seed contact does not have
phone, then `resolveRecipient` returns `null` and the message dies in
`missing_phone_number` — it was like this in the baseline, in task1 and in task4. No message
never went out with `status='sent'` here.

To truly exercise the branch, Task 4e **temporarily** pointed to the seed session
for session WAHA who is `WORKING` and gave the contact WAHA's own account number
(sending to himself — real, without a third party in between), sent **through the screen**, measured, and
**reverted both fields** to their original values. Measured in `messages`:

```
status = sent · external_id = 3EB0644366757BD8B9CA71 · error_code = null
```

`external_id` non-null is the ID that WhatsApp returned: the message actually went out, at least
`adapter.send`, with `parseWahaMessageId` on the other side of the sea.

### The Postgres location segfaulted in the middle (and this is not refactor regression) — task4

The first and second executions of the journey were dirty — toast `No active organization` and
`/app/radar` redirecting to `/app`. Both symptoms are the same defect:
`loadAuthUser` (`lib/auth/server.ts`) **discards the error** from `select` in
`user_organizations`, then a query failure becomes "user without organization".

Query failure was measured at source: `docker logs supabase_db_deskcomm-crm` shows
`server process ... was terminated by signal 11: Segmentation fault` at 18:22:51 and
18:28:41 UTC — exatamente as duas janelas —, o PostgREST respondendo `503 PGRST002` e o
GoTrue `FATAL: the database system is in recovery mode`. The same container already had
segfaulted 2× at 15:28/15:29, **before** baseline execution. It's a local stack defect
(pgvector/pg17 + Realtime walsender), pre-existing, and the Tasks production diff
4b/4c/4d toca 3 arquivos — `app/api/v1/messages/_handler.ts`, `lib/channels/types.ts` e
`lib/channels/adapters/waha.ts` — none of them in the auth or radar path. The third
execution, with the bench standing, passed 3/3 and is the one recorded here.

---

## `task5/` — the journey with pacing consulting channel capability (Task 5)

A Task 5 ligou a capability (Task 2) no motor de pacing (Task 1): o gate pergunta
`capabilitiesOf(ctx.provider).banRisk` and, when the channel is not at risk of being banned, the verdict
loads `skipped: 'not_applicable'` to `before_send_traces`. **In production none of this
still happens** — ctx sets `provider: 'waha'` (the column is born in Task 6), `banRisk`
continues `true` and the gate evaluates as always. This folder is proof of that: CSV has to
exit identical to the baseline, and exit.

| Archive | What proves |
|---|---|
| `evidence/channels/task5/01-login.png` | login + MFA on the real account, with the HEAD build |
| `evidence/channels/task5/02-qr.png` | Connections showing actual session state WAHA |
| `evidence/channels/task5/03-inbox.png` | inbox loads the 3 tenant conversations |
| `evidence/channels/task5/04-texto-enviado.png` | text sent by inbox |
| `evidence/channels/task5/05-audio-enviado.png` | audio sent by inbox |
| `evidence/channels/task5/06-followup.png` | follow-up scheduled via screen |
| `evidence/channels/task5/07-radar.png` | Risk Radar loaded |
| `evidence/channels/task5/gates.csv` | the chain of a REAL AI turn, **identical** to the baseline (`diff` empty, exit 0) — `pacing,pass`, without `skipped`, because the channel is WAHA |

Build served: `BUILD_ID etodPjlZdqc6OfLt3T50q` (made **after** the `main` merge, which
previous build — `4W3v83yHSysyCUIj3YQLD` — did not contain it). Worker restarted before shift:
the changed gate runs on the worker (`inbound-turn`/`followup-turn`), not on Next, and the process
who was standing was carrying `before-send.ts` from the disk before the change.

**What this CSV does NOT prove (declared):** the `banRisk: false` branch. No session is
`meta_cloud` — there is no way to be, the provider is literal. Who proves this branch, including the
arrival of `skipped` on the bench line, it's `tests/unit/gate-pacing-capability.test.ts`.

---

## `task6/` — the journey with `provider` coming from DATABASE (Task 6)

Task 6 removed the last two `'waha'` literals from the production path: the
sending resolves the adapter by `channel_sessions.provider` (`app/api/v1/messages/_handler.ts`)
and `before_send`'s ctx reads the same column (`lib/agent-engine/guardrails/before-send.ts`).
As every existing session is born `provider='waha'` by `default` of migration 0087, **nothing
can change** — and that's what this folder measures.

| Archive | What proves |
|---|---|
| `evidence/channels/task6/01-login.png` | login + MFA on the real account, with the HEAD build |
| `evidence/channels/task6/02-qr.png` | Connections showing actual session state WAHA |
| `evidence/channels/task6/03-inbox.png` | inbox loads tenant conversations |
| `evidence/channels/task6/04-texto-enviado.png` | text sent via inbox — now with the adapter resolved by the column |
| `evidence/channels/task6/05-audio-enviado.png` | audio sent via inbox — `adapter.send` media branch |
| `evidence/channels/task6/06-followup.png` | follow-up scheduled via screen |
| `evidence/channels/task6/07-radar.png` | Risk Radar loaded |
| `evidence/channels/task6/gates.csv` | the chain of a REAL AI turn, **identical** to the baseline (`diff` empty, exit 0) |

Build served: `BUILD_ID 2M1TD9Dp7TONA5qDJ-_Ps`, done after the migration and the two
literal changes. Worker reset to `HEALTH_PORT=8797` before shift — `before-send.ts`
runs on the worker, and the standing process loaded the file before the change.

### Three intermediate measurements discarded, and why (stated, not hidden)

The first shift came out `stop,veto,contato_bloqueado`; the second was **skipped** ("lead in
human handoff"); the third came out `pacing,veto,outside_window`. None of the three are
comparable with the baseline, and has nothing to do with the diff of this task:

1. **`force_human`** — `provoke-agent-turn.ts` sends **the same text** every time, and this
   it was the 7th identical submission: the agent rightly concluded that the standard makes it unfeasible
   service by bot and applied human handoff *within the shift itself* (worker log
   01:08:03), three seconds before the chain runs. Data drift caused by measuring
   repeatedly with the same stimulus — not by code.
2. **`bot_silenced_until`** — remnant of the handoff above, which makes `isLeadInHandoff`
   abort the turn **before** `before_send` (no trace is born).
3. **`outside_window`** — it was 10:10 p.m. EDT, and the standard courtesy window ends at 10 p.m. It is
   difference in CLOCK, not code: the baseline was recorded during the day.

Comparing the baseline to any of them would be a confounding test — two variables changing
(the diff **and** the state/time) with just one answer. The three variables were controlled before
of valid measurement: `force_human` and `bot_silenced_until` returned to `false`/`null` (the value
they had when the baseline was recorded), and a **temporary** line at `channel_knobs`
(`window_end_hour = 23`, `number_activated_at = now() - 60 dias`, so as not to fall into the
warm-up) reproduced the "inside the window" condition. **The line was subsequently deleted** —
`channel_knobs` returned to zero lines, which is as it was. What remains in the database is the state
prior to measurements.

---

## `fase2/` — the CLOSING test for Phases 0–2 (Task 7)

Same journey, same instrument, against `BUILD_ID TQnQ6CYeKMo7ioGwH2uBC` (28/07 08:46),
done **after** the exchanges of this task. Worker restarted at `HEALTH_PORT=8797` before
turno: `before-send.ts` and `lib/ai/runtime/agent.ts` run there.

| Archive | What proves |
|---|---|
| `evidence/channels/phase2/01-login.png` | login + MFA on the real account, with the HEAD build |
| `evidence/channels/phase2/02-qr.png` | Connections showing actual session state |
| `evidence/channels/phase2/03-inbox.png` | inbox loads tenant conversations |
| `evidence/channels/phase2/04-texto-enviado.png` | text sent by inbox |
| `evidence/channels/phase2/05-audio-enviado.png` | audio sent by inbox — media branch |
| `evidence/channels/phase2/06-followup.png` | follow-up scheduled via screen |
| `evidence/channels/phase2/07-radar.png` | Risk Radar loaded |
| `evidence/channels/phase2/08-envio-real.png` | manual send that **arrived at the channel** (`status='sent'`, `external_id='3EB0C84FF2954F12B3D118'`) — proof that `resolveSessionRef` delivers the right identifier to the thread, and doesn't just compile |
| `evidence/channels/phase2/gates.csv` | the chain of a REAL AI turn, **identical** to the baseline (`diff` empty, exit 0) |
| `evidence/channels/phase2/unit.txt` | unitary suite: 1080✓/1✗ (the ✗ is inherited from `main`) |
| `evidence/channels/phase2/typecheck.txt` | `tsc --noEmit` exit 0 |
| `evidence/channels/phase2/lint.txt` | eslint exit 0 — 156 warnings, 0 errors (same as baseline) |
| `evidence/channels/phase2/lint-channels.txt` | new green lint: 53 known debt files, none new |
| `evidence/channels/phase2/test-db.txt` | `pnpm test:db` exit 0 — install ✓, update ✓, 373✓/1 skipped |

### Temporary state of the actual send — applied and rolled back (declared)

The sending branch is not reachable from the seed: the seed's contacts do not have a phone, and the
session is `STOPPED`. To exercise it, the radar session was aimed **temporarily**
for the real session that is `WORKING` in the container, and the contact received its own number
channel account (sending to yourself). Measured, and both fields **revert** to the values
original (`e2e-radar-session` / `STOPPED` / null phone number), checked after the reversal.

### What this measurement did NOT prove

Actual send **audio** failed with `waha_error` / `waha_500: ECONNREFUSED 127.0.0.1:54321`:
the container does not reach the signed Storage URL of the host. It is a limitation of the local environment (the
same branch of media was already proven in unity and in the journey), not regression — and the error
It proves that the media branch arrived at the channel with the right session, otherwise it would have failed sooner.

## `fase3a/` — Meta template contract

| Artifact | What proves |
|---|---|
| `evidence/channels/phase3a/prova-erros-meta.md` | the 3 experiments that separate 132000 (count) from 132012 (format), measured against the real Graph API |
| `evidence/channels/phase3a/envio-real-buildcomponents.txt` | the `components[]` that `buildComponents` assembles is **accepted** by Meta (`wamid`, `accepted`), and the same payload with 1 parameter removed by hand returns **132000** |

Re-gerar o segundo: `pnpm exec tsx --env-file=.env.local scripts/spike-send-template.ts`.
There are **two** real messages on a person's cell phone — don't do it in a loop.
