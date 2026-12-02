# Lot 12 · G2 — sabotages with prediction written before running

Measured SHA: see `git log -1` of the commit that brings this file. clean tree
(`git status --porcelain` empty) before each sabotage and after each
reversal — given in the 19 rounds.

**Green base**, 13 files that touch the group's modules (the 6 changed, plus
the 4 that matter `CRMSidePanel`/`useUpdateContact`/`crm-summary` and the 3 guards
from i18n, because one of the fixes changes a translation key):

```
 Test Files  13 passed (13)
      Tests  75 passed (75)
```

The prediction for each line was written BEFORE the round. The "measured" column is the
footer of vitest, which is the authority; the names came from the lines `FAIL`.

| # | PR | mecanismo sabotado | previsto | medido | bate |
|---|---|---|---|---|---|
| S1 | 909 | button label returns to `t("Lead")` | 1/6 | `1 failed \| 5 passed (6)` | yes |
| S2 | 909 | the click stops opening the dialog (`onClick={() => {}}`) | 1/6 | `1 failed \| 5 passed (6)` | yes |
| **S2c** | 909 | **CONTROL** — SAME S2 sabotage on integration status (product and test restored from `origin/integracao/triagem-15set-l12`) | **0/6** | `6 passed (6)` | yes |
| S3 | 944 | `crm_pipelines!inner(` → `crm_pipelines(` | 1/2 | `1 failed \| 1 passed (2)` | sim |
| S4 | 944 | embed `crm_stages(name)` fora do `select` | 1/2 | `1 failed \| 1 passed (2)` | sim |
| S5 | 944 | `.eq` of archived pipeline moved AFTER `.limit(3)` | 1/2 | `1 failed \| 1 passed (2)` | yes |
| S6 | 944 | `line-clamp-2` volta a `truncate` | 1/5 | `1 failed \| 4 passed (5)` | sim |
| S6b | 944 | `title={ondeEstaOLead(...)}` removido dos dois pontos | 1/5 | `1 failed \| 4 passed (5)` | sim |
| S7 | 944 | the screen says "Won"/"Lost" instead of reading the pipeline | 1/5 | `1 failed \| 4 passed (5)` | yes |
| S8 | 944 | `vocabulary` outside route embed | 1/2 | `1 failed \| 1 passed (2)` | yes |
| S9 | 946 | chip filter returns to `!tags.includes(v)` (without normalizing) | 2/4 | `2 failed \| 2 passed (4)` | yes |
| S10 | 946 | dedupe do `add()` volta a `tags.includes(tag)` | 1/4 | `1 failed \| 3 passed (4)` | sim |
| S11 | 946 | the route stops normalizing what it returns | 1/6 | `1 failed \| 5 passed (6)` | yes |
| S12 | 946 | URL do hook → `/api/v1/conversation-tags` | 1/4 | `1 failed \| 3 passed (4)` | sim |
| S13 | 946 | `.order("updated_at", { ascending: false })` removido | 1/6 | `1 failed \| 5 passed (6)` | sim |
| S14 | 946 | `.limit(CONTATOS_LIDOS)` removido | 1/6 | `1 failed \| 5 passed (6)` | sim |
| S15 | 946 | `.slice(0, TETO_DE_TAGS)` removido | 1/6 | `1 failed \| 5 passed (6)` | sim |
| S16 | 946 | volta a mandar `error.message` do Postgres ao navegador | 1/6 | `1 failed \| 5 passed (6)` | sim |
| S17 | 946 | `invalidateQueries(["contact-tag-vocabulary"])` removido | 1/2 | `1 failed \| 1 passed (2)` | sim |

**18 line predictions, 18 exact.** One caveat about my own summary: the
sum I wrote on the forecast sheet said 20 red cases in total, and the
measured is 19 — my arithmetic error when adding the column, not divergence of
no lines.

## O que o S2c comprova

The review stated that the #909 test saved the LABEL and not the POINT OF USE, and
that changing `onClick` to a no-op would not fail anything in the entire repository.
This was MEASURED here, and it is true: in the state of integration, sabotage leaves
6 green cases. With the new case — which clicks the button and waits for the dialog — the same
sabotage produces 1 red (S2). The hole existed and is closed.

The new case is only possible because `useDefaultPipeline`'s mock started returning
a real pipeline: with `data: null` the `<NewLeadDialog>` never enters the tree,
so a test that clicked would have nothing to find.

## Sabotages that the review predicted as harmless and now bite

- **S12** (hook URL): The review predicted "0 red cases across the entire suite, and
`typecheck` and `eslint` also pass". With the new assertion about the argument from
`get`, gives 1 red.
- **S3** (`!inner`): the stuntman solves `crm_pipelines.is_archived` by path
inside the line, with or without `!inner`. Who disapproves now is the espionage of the
`select` string.
