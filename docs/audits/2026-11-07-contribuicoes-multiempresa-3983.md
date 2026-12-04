# Audit — multi-company facility contributions (#3983)

**Date:** 2026-11-07 · **Measured against:** `origin/main` @ `0d1c3faced66243b5d2673952e0dae85d988e368`

**Scope:** classify, item by item from the issue table #3983, what is already in `main`,
what remains in open PR and what was left out. **No product changes, none
closing of PR or issue due to this audit.** What is decided here is the verdict
measured, with the evidence that measures it.

**Method:** for each PR cited: `gh pr view N --json state,mergeable,mergedAt,mergeCommit`
and, when `MERGED`, `git merge-base --is-ancestor <merge_sha> origin/main` (the merge is
in `main` is the part that "Embedded" states). Then `git grep -n` of the symbol that the
PR created, **in the file he not only touched but added line**. The status of the column
"Status" of the issue is what it said on 2026-11-04; the "Measured" column is what the repository
respond today. Where the two diverge, it is worth measuring — and the divergence is noted.

**Result:** 22 PRs measured (21 from the table + #4025, mentioned in the complement) ·
**14 incorporated** · **7 open** · **1 out (closed without merge)** ·
0 PRs with merge that is not in `origin/main`.

---

## How to use this document

**Each line contains the command that measures it. It is the command that counts, not the verdict.** This
report is a snapshot of 2026-11-07 and ages like any other: before acting
on a line, run the command again. To reclassify everything at once:

```bash
gh pr view <N> -R melgarafael/DeskcommCRM --json state,mergeable,mergedAt,mergeCommit
git merge-base --is-ancestor <merge_sha> origin/main && echo SIM
```

---

## Final table

### Incorporados (14)

All with ancestral merge commit from `origin/main` — verified by
`git merge-base --is-ancestor`, 14/14 `YES`.

| PR | Crop | Status on issue | Evidence at `main` (file:line) | Recommendation |
|---|---|---|---|---|
| [#3883](https://github.com/melgarafael/DeskcommCRM/pull/3883) | fix(rbac): reuse paper in visibility helpers | Embedded | `supabase/migrations/20261103032500_9090_visibilidade_papel_unico.sql:13` (`with actor as materialized`) · merge `7ecb7908a3` | Nothing to do. |
| [#3979](https://github.com/melgarafael/DeskcommCRM/pull/3979) | fix(admin): add the entire period in the usage and cost panel | Embedded | `lib/admin/usage-pages.ts:2` (`lerPaginasDeUso`) · merge `4d052ccc71` | Nothing to do. |
| [#3982](https://github.com/melgarafael/DeskcommCRM/pull/3982) | fix(pipeline): preserve the rereading period between redesigns | Embedded | `hooks/kanban/useBoard.ts:62` (`chaveDoQuadro`) · merge `632f5cd7c6` | Nothing to do. |
| [#3987](https://github.com/melgarafael/DeskcommCRM/pull/3987) | fix(admin): explain the relationship between companies and conversations | Embedded | `app/api/v1/admin/tenants/_lista.ts:104` (`conversations_count`) · merge `63f4094404` | Nothing to do. |
| [#3989](https://github.com/melgarafael/DeskcommCRM/pull/3989) | fix(onboarding): require the company indicated in the tab itself | Open Source PR | `app/actions/onboarding/acceptWelcome.ts:25` (`organization_changed`) · merge `74b2d3f62d` | Update issue line: already entered. |
| [#3990](https://github.com/melgarafael/DeskcommCRM/pull/3990) | fix(avatar): check human access before signing the photo | Open Source PR | `app/api/v1/contacts/[id]/avatar/route.ts:111` (`navegador = true`) · merge `a57e9e1db4` | Update issue line: already entered. |
| [#3994](https://github.com/melgarafael/DeskcommCRM/pull/3994) | fix(usage): identify dollar and unpriced calls in the panel and CSV | Open Source PR | `app/api/v1/admin/usage/route.ts:35` (`ai_unpriced_count`) · merge `25c9b47c21` | Update issue line: already entered. |
| [#3996](https://github.com/melgarafael/DeskcommCRM/pull/3996) | feat(mcp): read media derivatives with explicit permission in the token | Open Source PR | `docs/mcp/derivados-do-historico.md:1` + scope on token · merge `40413e32da` | Update issue line: already entered. |
| [#3997](https://github.com/melgarafael/DeskcommCRM/pull/3997) | fix(negocio): identify the card before confirming the loss | Open Source PR | `components/kanban/LoseLeadDialog.tsx:52` (`leadLabel`) · merge `f8851cb62d` | Update issue line: already entered. |
| [#4001](https://github.com/melgarafael/DeskcommCRM/pull/4001) | fix(radar): remove closed business proposals from review | Open Source PR | `lib/leads/radar-de-risco.ts:524` (`candidatosARevisao`) · merge `d326fa6eee` | Update issue line: already entered. |
| [#4002](https://github.com/melgarafael/DeskcommCRM/pull/4002) | fix(build): preserve canvas bindings installed in standalone | Open Source PR | `Dockerfile:76` (`cp -a node_modules/.pnpm/@napi-rs+canvas* …standalone`) · merge `7446ad90b2` | Update issue line: already entered. |
| [#4003](https://github.com/melgarafael/DeskcommCRM/pull/4003) | fix(worker): respect stopping during session reconciliation | Open Source PR | `lib/agent-engine/edge/crm/session-reconciler.ts:606` (`reconcileSessions(pool, cfg, log, signal)`) · merge `bfc9bd2f2e` | Update issue line: already entered. |
| [#4011](https://github.com/melgarafael/DeskcommCRM/pull/4011) | fix(pipeline): require organization and stage of the same pipeline in the bank | Open Source PR | `supabase/migrations/20261104171703_9111_integridade_organizacao_funil_etapa.sql:18` (`crm-integridade-funil-etapa-v1`) · merge `67df76a7bb` | Update issue line: already entered. |
| [#4025](https://github.com/melgarafael/DeskcommCRM/pull/4025) | feat(contact): fill in the fields configured during registration | issue complement | `components/contacts/NewContactDialog.tsx:29` (`camposPorEscopo`) · merge `ef6bd51ceb` | Promote from addon to main table. |

### Open (7)

| PR | Crop | Measured status | Evidence | Recommendation |
|---|---|---|---|---|
| [#3993](https://github.com/melgarafael/DeskcommCRM/pull/3993) | fix(build): complete Sentry dynamic modules in standalone | `OPEN` · `MERGEABLE` · green checks · `mergeStateStatus=CLEAN` | `gh pr checks 3993` flawless; head `fix/standalone-runtime-sentry` | **Only PR on this front ready for review.** Request review from maintainer; do not rewrite. |
| [#3998](https://github.com/melgarafael/DeskcommCRM/pull/3998) | feat(handoff): assign via queue with optional external notice and receipts | `OPEN` · `CONFLICTING` | `gh pr view 3998 --json mergeable` | Need to update on `main` (conflict). Re-port the delta; no rebase on this audit. |
| [#4007](https://github.com/melgarafael/DeskcommCRM/pull/4007) | feat(service): separate commercial context and scopes by option | `OPEN` · `CONFLICTING` | ditto | idem; is the base of #4010 (stacked). Update this first. |
| [#4009](https://github.com/melgarafael/DeskcommCRM/pull/4009) | feat(catalog): send unpublished photos in batches by option | `OPEN` · `CONFLICTING` | ditto | idem. |
| [#4010](https://github.com/melgarafael/DeskcommCRM/pull/4010) | feat(warnings): retrieve episodes with authorized session and receipt | `OPEN` · `CONFLICTING` | ditto | idem; depends on #4007 — update after him, without assuming duplicity of privacy. |
| [#4015](https://github.com/melgarafael/DeskcommCRM/pull/4015) | feat(contact): create and link the person by business atomically | `OPEN` · `CONFLICTING` · migration `9112` | head `feat/contato-criado-pelo-negocio`; baseline with new block | idem; renumber the migration in the merge (see §1). |
| [#4016](https://github.com/melgarafael/DeskcommCRM/pull/4016) | feat(assistant): generalize the internal optional query pilot | `OPEN` · `CONFLICTING` · migration `9113` | head `feat/assistente-interno-optativo` | idem; renumber the migration in the merge (see §1). |

### Out (1)

| PR | Crop | Measured status | Evidence | Recommendation |
|---|---|---|---|---|
| [#4017](https://github.com/melgarafael/DeskcommCRM/pull/4017) | feat(inbox): expose additional readiness without changing quick command | `CLOSED` on 2026-11-05T04:31:21Z, **no merge** | `gh pr view 4017 --json state,mergedAt` → `CLOSED`/`null`; `supabase/migrations/20261104174030_9114_…` **does not exist** in `origin/main` (the track jumps from `9111` to `9206`) | **Maintainer's decision**: keep closed or reopen with renumbered migration (`92xx`) and re-port over `main`. Do not reopen as is: the number `9114` is behind `main` (`9241`). |

---

## Disagreements preventing clean upgrade

### 1. Migration numbering (`<timestamp>_<NNNN>_<slug>`)

The name carries **two** orderings and they do not coincide. Measured in `origin/main`
(`0d1c3face`, 651 migrations):

```bash
git ls-tree --name-only origin/main supabase/migrations/ | sed 's#.*/##' | grep -E '^[0-9]+_[0-9]+_'
```

| Measurement | Result |
|---|---|
| NNNN duplicated in base | **0** |
| Pairs in which the NNNN increases and the timestamp **decreases** | **64** |
| Points where the file order has a **larger NNNN before** a smaller one | **68** |

Measured examples: `20260718120000_0037` comes before `20260717190001_0038`;
`20261103163315_9097` comes before `20261103150000_9098`. In other words: **the order of
application is the timestamp of the name; NNNN is a label, not an order.** That's why "the next
number" is not read in the listing — the person measuring is `pnpm checar:colisao-de-migration`
(the script declares the ruler: collision fails, delay does not).

On this front, the three PRs ported carry `9112` (#4015), `9113` (#4016) and `9114`
(#4017), while `main` is already at `9241`. No collision today (measured: `9112`, `9113`
and `9114` do not exist in `origin/main`; the track skips from `9111` to `9206`), but the
files would enter the chain **between `9111` and `9206`**, out of the order in which they were
written, and the baseline appendix derived from them arises from this position.
Recommendation: **renumber to `92xx` in the merge**, with a migration per PR, without touching
in migration already applied.

### 2. Baseline block after `anon` scan (the recurring defect)

`baseline.sql` is *dump + appendix*, applied in its entirety to all `update.sh`, in autocommit.
Per-table privilege scan ends at `$grants_9037$;`
(`supabase/baseline.sql:73139` in `main`), and the following block declares itself the last:

```
supabase/baseline.sql:73141  -- ---- travas do modo somente leitura do suporte, depois de toda tabela (migration 0274) ----
```

The file itself says the rule: *"THIS CALL IS THE LAST BLOCK OF THE FILE. New table,
column `organization_id` new, RLS on or grant to `authenticated` enter BEFORE it."*
New block **after** the scan is not covered by it: the table/column arrives after the
`revoke all … from anon` and after the locks, and `update.sh` has a state
intermediate different from the end. The ruler that charges this lives in
`tests/unit/apendice-do-baseline-espelha-a-migration.test.ts` (*"lives in the middle of the baseline,
before the last scan block"*) and in
`tests/invariants/grants-explicitos-das-tabelas-do-apendice.test.ts` (appendix table
without `grant` himself disapproves).

Measured in two PRs open **today** (final hunk of `git diff merge-base..head -- supabase/baseline.sql`,
against the scan line on the same head):

| PR | `$grants_9037$;` no head | New block enters | Objects added | Situation |
|---|---|---|---|---|
| [#4239](https://github.com/melgarafael/DeskcommCRM/pull/4239) | 73153 | **76598** (end of file, total 76634) | `alter table public.channel_sessions` + `create unique index channel_sessions_olx_account_id_ativo_unique` | **after** the sweep and locks |
| [#4249](https://github.com/melgarafael/DeskcommCRM/pull/4249) | 73142 | **76588** (end of file, total 76603) | `alter table public.contacts` | **after** the sweep and locks |
| [#4256](https://github.com/melgarafael/DeskcommCRM/pull/4256) | 73161 | 71838 | `alter table public.recurring_entries` + index | before — as |

The third case of the fleet mentioned in the order **was not identified by measurement** in this
audit (see "What wasn't checked"). Correction for both measurements: move the block
to **before** `$grants_9037$;`, keeping it idempotent, and reapply the baseline in
`install` and `update`.

### 3. The issue table is behind the repository

17 lines say "Open Source PR"; **9 of them are already merged into `main`** (#3989, #3990,
#3994, #3996, #3997, #4001, #4002, #4003, #4011). #4025 is only in the complement, despite
incorporated. The issue is updated by the maintainer; this audit delivers the evidence,
do not edit the issue.

---

## Recommendations (none implemented by this audit)

1. **#3993** is the only one ready: `MERGEABLE`, green checks, `CLEAN`. Request review.
2. **#3998, #4007, #4009, #4010, #4015, #4016** need update on `main`.
   Ordem: #4007 before #4010 (declared stacking); #4015/#4016 renumber the migration
   to `92xx` in the same movement. Do not use rebase or `--force`.
3. **#4017** remains closed without merge and without equivalent in `main`. Reopen with number only
   new and re-port; maintainer's decision.
4. **#4239 and #4249**: move the baseline block to before `$grants_9037$;` before
   any merge — it's the same defect that crashes the PRs schema queue.
5. Update the issue table with merge sha and promote #4025 — when the maintainer
   want; This audit does not change the issue.

---

## What has not been checked

- **No bank was applied**: I did not run `pnpm test:db` nor `install.sh`/`update.sh`;
  schema verdicts are file reading + `git grep`, not execution.
- **No CIs were rerun**. The check status comes from `gh pr checks` at the time of
  reading (2026-11-07), not a new run.
- **The third PR locked by the baseline block** mentioned in the dispatch was not
  identificado: I measured today's open PRs with `supabase/baseline.sql` in the list of
  files and found two (#4239, #4249); the third may be from another front or already have
  been corrected.
- **Rename/renumbering was not tested**: I did not run `pnpm checar:colisao-de-migration`
  over the heads of the open PRs (the script measures the PR diff against `origin/main`; run it
  would require a checkout per PR).
- **The reason for closing #4017** is not in the PR comments (just the body); to
  "closed without merge" rating is measured, intent is not.
- **Content from `#3996`**: I checked the document and merged it; I did not rerun the matrix
  token permissions.

---

## Rating sabotage

Three embeddings proved by `git grep -n` (full log at `/tmp/dk-g713-sabot.log`,
outside the repository): **#3883** (`with actor as materialized`) → found it in
`…_9090_visibilidade_papel_unico.sql:13`; **#3982** (`chaveDoQuadro`) → found it in
`hooks/kanban/useBoard.ts:62`; **#4011** (`crm-integridade-funil-etapa-v1`) → found it in
`…_9111_integridade_organizacao_funil_etapa.sql:18`. **3/3 GOT IT**; no verdict was
demoted. Additional control: 14/14 merges are ancestors of `origin/main`.
