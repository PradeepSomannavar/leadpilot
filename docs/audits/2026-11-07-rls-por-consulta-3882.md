# Authorization context per query: what was measured (issue #3882)

**Data:** 2026-11-07 · **Base:** `origin/main` `9fa6e0016a` · **Postgres:** `pgvector/pgvector:pg15`
**Scope:** measurement and analysis. **No commercial code from the derived installation was ported.**

## What this document is (and what it is not)

#3882 proposes to share a context optimization of
authorization applied to a derived installation, and makes it clear that only the part
generic matters. This document delivers three things measured here, in the tree
from `main`: how much does the current RLS cost **per line**, what does the already merged clipping
(`#3883`, `supabase/migrations/20261103032500_9090_visibilidade_papel_unico.sql`) economiza
in fact, and which slice would still make sense at the core — with the decision for the
mantenedor.

**Not measured here:** the original installation. Her numbers (section 4) are the
published in the issue, with the method declared by those who measured them; were not
reproduced in this tree and do not enter into any gain conclusions.

## How it was measured

1. Disposable container `pgvector/pgvector:pg15`; Supabase stubs prelude
taken from `scripts/test-db.sh` (lines 199–378) and `supabase/baseline.sql`
applied with `ON_ERROR_STOP=1` — the same path as gate `invariants`.
2. Synthetic dataset, two organizations, `settings.visibility_mode =
   'own_and_unassigned'`: 5,000 contacts + 5,000 conversations per organization and
5,000 businesses in organization A; then +15,000 of each in organization A
(20,000 lines) to measure **scale**.
3. Actual RLS session: `set role authenticated` + `set_config('request.jwt.claims',
   '{"sub":"<uuid do atendente>"}')` — this is the same contract as `auth.uid()`
   (`supabase/baseline.sql`, stub em `scripts/test-db.sh:368`).
4. Each query ran **5 times**; the table shows the median, minimum and maximum of
   `Execution Time` do `EXPLAIN (ANALYZE)`. Scripts: `/tmp/g695-seed-base.sh`,
   `/tmp/g695-medir.sh` (worktree `wt-695-ajuda`), log `/tmp/dk-g695-medir.log`.

## 1. RLS is evaluated by LINE — and `LIMIT` does not limit it

Plan `select count(*) from public.conversations` as `agent` (20,000
lines in the organization), `EXPLAIN (ANALYZE, costs off)`:

```
Aggregate (actual time=102.863..102.878 rows=1 loops=1)
  InitPlan 1 (returns $0)
    ->  Result (actual time=0.621..0.622 rows=1 loops=1)
  ->  Seq Scan on conversations (actual time=56.749..101.885 rows=20000 loops=1)
        Filter: ($0 OR (hashed SubPlan 2) OR ... OR ((assigned_to_user_id IS NULL) AND (hashed SubPlan 4)) ...)
        Rows Removed by Filter: 5000
```

Two readings, and both matter to #3882:

- **What is already by appointment:** `fn_is_platform_admin()` became `InitPlan 1` and the
  calls to `fn_conversation_scope()` became `hashed SubPlan` — in other words, the
"context once per query" design **already exists** in this policy, and it is because
This means that the cost of `count(*)` grows little with the number of lines.
- **What continues per line:** `assigned_to_user_id = auth.uid()`,
`assigned_to_user_id is null` and the other predicates are evaluated in each
of 20,000 lines (`Rows Removed by Filter: 5000`). A `LIMIT 25` **no**
reduces that work: which is applied before ordering and limiting.

| Consulta (agent, `own_and_unassigned`) | 5.000 linhas | 20.000 linhas (4×) |
|---|---:|---:|
| `contacts` ordered by `last_activity_at`, `limit 25` | 79.19ms | 87.93ms |
| `count(*)` in `conversations` | 96.32ms | 124.13 ms |
| `crm_leads`, `limit 50` | 29.45 ms | 30.06ms |

Growing the table 4× cost between **+2%** and **+29%**, not 4×: the bulk of
work is constant by appointment. Where it really grows is in what the issue
original calls "channel/wallet/contact helpers" — which `main` **doesn't
exist** with those bodies.

## 2. A/B of the clipping that is ALREADY in the nucleus (`#3883` / migration `9090`)

The PR #3883 (merged in `7ecb7908a3`) exchanged the two calls
`fn_user_role_in_org(p_org)` for a `with actor as materialized` in
`fn_can_view_lead` and `fn_can_view_conversation`. Measuring the **previous** body
(two calls) against **main** (one), in the same database and same dataset
20,000 lines:

| Consultation | Previous body (2 calls) | Main body (1 call) | Δ |
|---|---:|---:|---:|
| `crm_leads`, `limit 50` | 56.60 ms (min 55.40 · max 61.09) | 27.07 ms (min 26.14 · max 29.28) | **−52%** |
| `count(*)` in `conversations` | 119.71 ms (min 112.59 · max 137.35) | 116.96 ms (min 113.21 · max 122.83) | −2.3% (within noise) |

**Honest reading:** paid call deduplication where the helper falls into the filter
by line (deals: −52%, stable at 5 runs); at `conversations`, where the
policy already resolves the context by `InitPlan`/`hashed SubPlan`, it doesn't change anything
measurable. Gain of "context by query" **doesn't** come from this cut - it comes from
the predicate ceases to be per line, which is exactly what the original proposal
describes and what `main` doesn't yet have.

## 3. Minimum generic slice that would make sense at the core

1. **Paper solved once per policy assessment** — already delivered by #3883;
   nothing to do.
2. **Context (actor, membership, support, scopes) separated from decisions by
   row attribute**, exposed as uncorrelated subquery by policy
   (`InitPlan`), no client-controllable GUC, and no inter-instruction cache.
   It's the missing part — and the one that needs review by the maintainer, because it changes
   the form of **all** policies that use it.
3. **Invariant that measures recalculation, not latency** (like
   `tests/invariants/visibilidade-papel-unico.sql` already does it with spies
   transactional): without it, a future regression returns to evaluation by line and
   no behavior test notices.

Outside the minimum slice, on purpose: any channel, wallet or
contact of the derived installation, and any exchange for `service_role`, removal
of RLS or timeout increase.

## 4. Source installation numbers (published in #3882, not reproduced here)

Method declared by measurer: TTFB observed by a browser's Network/CDP
authenticated, **three sequential GETs per endpoint**, no disk cache
reported and no competing build. It's not total painting time.

| Path | History 10/30 | Median on 03/11 (3 samples) |
|---|---:|---:|
| `contacts?order_by=last_activity_at&order_dir=desc&limit=25` | 8.019,857 ms | 490,863 ms |
| `pipelines/:id/board` | 9.993,225 / 8.096,240 ms | 1.154,487 ms |
| `conversations?comando=aguardando&limit=50` | 5.310 ms | 644,389 ms |
| `conversations/counts` | HTTP 500 em ~8,6–9,3 s | 2.613,403 ms |

Counterpoint that the issue itself registers and which is worth repeating: in the actual reload of the
Inbox, with competing auxiliary requests, the list took **2,940.893 ms**.
That is, 644 ms is the best sample, not the guaranteed behavior.

## 5. Objective question to the maintainer

> A `main` would accept a slice that moves the authorization context (actor,
> membership, support, scopes) for an uncorrelated subquery by
> policy — `InitPlan` — keeping predicates per line attribute and
> composite policies as they are today, with an invariant that proves the evaluation
> single per query (and not latency)? If yes, the cutout is a policy of
> reference + invariant, for review before touching the others.

If the answer is "not now", this issue closes as a measurement: the cut
portable has already entered (#3883), the rest depends on RLS architecture decisions
that it is not up to an external contribution to decide alone.
