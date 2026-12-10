# Event bench: capture, delivery and uncertain effect

This document covers the PROG-019 task 3 proof of mechanism. The code lives in
`experiments/extensions/events/`; it does not implement extensions in the CRM runtime.

## Question and border

**CONFIRMED in source:** the migration
`supabase/migrations/20260912200000_0239_registro_nao_fica_pendente.sql` does
`contact.updated`, among other facts, was born `done`. The command
`message.send_requested` remains `pending`. Capturing only the pending queue loses
these facts. PROG-017 proposes a short output box in INSERT, followed by
asynchronous unfolding by target.

**Literal reuse:** the probe extracts the entire statement from `event_log`
the baseline, preserving columns, defaults and checks; adds the primary key
from `id`. It also reads migration 0239 from the first function, preserving both
functions, type list, BEFORE INSERT trigger and backfill. The transformations are
only `public` → exclusive schema on which the experiment runs, corresponding setting
of `search_path` and removal of lines `revoke`/`grant`/`notify`, which depend on the
roles Supabase or PostgREST. The JSON records the SHA-256 hashes of the two sources and
saves the transformed SQL as evidence. Future changes to the font are noticed
in the next run; the bench does not maintain a dissenting copy of the list of facts.

**Experimental Fixture:** `fixture.sql` adds fixed signatures in revision 1,
outbox, receipts by destination and two synthetic effect books. They are not
publishable migrations. Does not apply the full baseline, additional indexes,
FK for Organizations, RLS/Auth, Current `emit_event`, Actual Drain, or Contacts Domain.
The fact is inserted by SQL with explicit payload `{"synthetic":true}`. The semantics
0239's birth date is real; issuance via screen, authorization and integration with CRM
remain pending for a complete environment.

Each run creates `bench_events_<uuid>` and preserves it for inspection. There is no DROP,
TRUNCATE, change from `public`, restart from Docker or read from `.env`. The DSN
needs to match the dedicated cluster created by the workbench. Before creating any
schema, `connectBenchDatabase` checks the DSN against the worktree marker and attests
the connected client itself, which will be used by the test. There is no connection
separate check followed by another unattested one. `connectEventsDatabase` applies
`search_path` and timeout only after this return; origin, consumers, observer,
receiver and subprocesses use this path. The common factory sets the parameters of
connection, no fallback to environment credentials. Loopback alone is not enough to
authorize execution. Subprocesses receive only minimal environment and context
full synthetic over IPC, without inheriting shell credentials.

## Drawing before measurement

The parameters are `PLAN` on the probe and are written to the report before measuring:

| Essay | Sample and experimental limit |
|---|---|
| Capture, rollback, commit order, concurrency and restart | 3 repetitions |
| Slow receiver and lost response effect | 3 repetitions, real HTTP on ephemeral port |
| INSERT with/without capture | 20 warm-ups per arm; 5 lots of 100 per arm; alternate order |
| Local recovery | 200 ms lease; SIGKILL subprocess after claim and before effect |
| HTTP | 1,000 ms limit per call |
| Outbox lock | 3 repetitions; observe up to 2,000 ms; then hold for another 100 ms |
| SQL | `statement_timeout` of 5,000 ms |

The numbers limit the experiment and are **not** SLA or approved budget for the product.
INSERTs uses autocommit, the same connection, table and payload on both arms.
Changing the trigger and warming up are left out of the samples. Trigger 0239
remains connected to both. Measurement includes Node, round-trip loopback and commit;
does not isolate CPU from trigger or measure contention of a VPS in production. The JSON contains
individual samples, mean, p50, p95, maximum and difference in means.

## What each check demonstrates

- `done_capture`: AFTER INSERT captures fact `done` and command `pending` without changing
  the meaning of neither state.
- `rollback_*`: event, cash and receipts created in the transaction disappear together
  in rollback. There is no ghost receipt.
- `commit_order`: transaction A creates before and commits after B; the box keeps
  both. A cursor just for `created_at` would have an unsafe boundary in this case.
- `concurrency_fanout_duplicate_*`: two connections unfold the same fact; there are
  three receipts, one per destination/signature/revision, with exact version. Two consumers
  compete for the same fate with `FOR UPDATE SKIP LOCKED`; only one gets the claim.
  A distinct destiny advances independently. Repeat completion does not duplicate
  the local effect, which shares transaction with state exchange.
- `lease_restart_*`: real subprocess undergoes `SIGKILL` after claim; other
  process recovers after expiration. Completion by old token is refused.
  This case does not simulate a POST that already left before the process died.
- `core_untouched_*`: registers used preserve status, `attempts` and
  `consumed_by` after delivery. The actual drain does not rotate on the bench; is not completed
  Full compatibility with your handlers.
- `subscription_scope`: signature from organization A does not generate delivery to B.
  It is proof of the fixture filter, it does not replace RLS testing.
- `slow_receiver_*`: the receiver holds the response; while it is pending,
  another INSERT and a local effect conclude. No HTTP happens inside the trigger
  or the originating transaction.
- `uncertain_effect`: the receiver confirms the database effect through an independent connection
  and destroys the socket before responding. The sending is `uncertain`; even after
  expires the lease, the automatic claim does not select it. The receiver's book proves
  an occurrence. The worker does not read this book to fake success: the next step
  stated is reconciliation by identity or human task.
- `outbox_blocks_origin_*`: another secure transaction `ACCESS EXCLUSIVE` in the box.
  `pg_stat_activity` and `pg_blocking_pids` show that INSERT is expecting lock;
  After releasing the box, the origin concludes. The proof measures causal dependence,
  regardless of machine speed.

## Run and audit

With the exclusive cluster already prepared, at the root of the worktree:

```sh
node experiments/extensions/events/probe.mjs
```

The console calls the same exported interface:

```js
const report = await runProbe({ databaseUrl, repoRoot, evidenceDir });
```

Outputs: `events-report.json` and `events-applied-0239.sql`. DSN absence returns
`blocked`; unexpected error returns `failed`, never success. `passed` requires all
checks run green and remain limited to the scope of mechanism described.

Connection factory integration has independent targeted verification:

```sh
node --test experiments/extensions/events/connection.test.mjs
```

It opens the four physical clients, checks their identities and schemas, runs
a real worker with valid context, refuses divergent context in another subprocess
and records an effect via the real HTTP receiver, consulted by the independent observer.
It does not repeat the benchmark or reclassify its historical measurements.

In the F1/F4 integration, this check passed (1 test, 0 failures); evidence in
`.superpowers/evidence/extensoes-bancada/events-connection-test.tap`. The previous review
of the mechanism and the photograph of the 29 checks continue with their dates and scopes.

## Architectural consequence

The design to be validated maintains a short input per fact and does fan-out outside the
original transaction. Uniqueness in the database and atomic local completion are required
to deal with repetition; lease alone does not prevent external effect duplication.
After the sending point, uncertain result should block automatic repetition.

A transactional box inevitably participates in the source recording. The decision
to adopt this mechanism needs to accept and observe this dependence, including
retention, locks, capacity and recovery. Swallowing trigger failure would cause recording
look healthy while losing the delivery guarantee.

## Measured result

**CONFIRMED on 2026-09-14, 21:20:32–21:20:35 UTC:** 29 checks passed
Node 22.22.3, macOS ARM64 and PostgreSQL 16.10 (Homebrew). The execution used the schema
`bench_events_8b79b7af6dc54c5abd3d38d5cbfa4539` do cluster exclusivo. A fotografia
audited is `.superpowers/evidence/extensoes-bancada/events-reviewed-report.json`;
`events-report.json` represents the most recent run and may change when the console
run again. The product database was not changed.

| INSERT, 500 samples per arm | Average | p50 | p95 | Maximum |
|---|---:|---:|---:|---:|
| Without experimental capture | 0,2165 ms | 0,1810 ms | 0,3566 ms | 1,3281 ms |
| With experimental capture | 0,2180 ms | 0,1980 ms | 0,3119 ms | 0,6724 ms |

The difference in means was +0.0015 ms in this run. She is small compared to
sample dispersion, without confidence interval or host load isolation;
**does not demonstrate a guaranteed cost nor allows you to set a product budget**.
The causal finding is stronger: the three real locks in the box produced waiting
`Lock/relation` on INSERT, with completion after approximately 103.6 / 101.9 / 102.4 ms
(including the deliberate 100 ms of rehearsal).

The three rounds of rollback left zero ghost events, cashiers and receipts.
The three out-of-order commits preserved both events. Each fan-out
competitor kept three receipts, and the two disputes for the same destination had
a winner; the two local destinations produced two effects in total. Three
subprocesses killed by `SIGKILL` were resumed with attempt 2. The previous token
was turned down while the new owner was still `processing`, before completion,
proving token custody in addition to state custody.

The three receivers with lost response consumed one effect each, while the
host registered `uncertain`, one attempt and no automatic eligibility after
the lease. Confirmation remained pending: this bench does not implement a protocol
of reconciliation from a real provider. The slow receiver allowed other recordings and
another destination to advance before releasing their response.

**Technical decision supported by the test:** keep the transactional short box as
viable candidate for the next CRM test, with durable and independent fan-out.
The proof does not eliminate its cost nor does it authorize promising exactly once external.
Remaining outside this bench: integration with CRM via the screen, complete baseline in
pg15 floor, signature update, execution authorization, purge/anonymization,
backpressure and consumption under prolonged load.
