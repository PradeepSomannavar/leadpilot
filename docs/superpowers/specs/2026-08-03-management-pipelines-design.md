# Screen pipeline management — design

**Date:** 2026-08-03 · **Branch:** `feat/gestao-funis` · **Base:** `origin/main@5a8f4a7`

## The problem

The product has multi-pipeline in the database since day 1 (`crm_pipelines` with `position`,
`is_archived`, `is_default`, `vocabulary`), but **no screen, route or action
create, rename, reorder, or remove a pipeline**. The only creator is the trigger
`trg_seed_default_pipeline_for_org` (`baseline.sql:2766`), which seeds a pipeline of
e-commerce ("Orders", 8 steps) in every new organization.

Two consequences, and the second is worse than the first:

1. Anyone who wants a second pipeline has no way. `/app/kanban` is a selector
   63-line read-only.
2. **Every new installation is born with the wrong pipeline** for those who are not e-commerce.
   A clinic opens the CRM and reads "Cart abandoned." *Stages* management now
   solved this one level down; the one with *funnels* was left behind.

The code already knew: `settings/tenant/pipelines/_client.tsx:50` ("⚠️ DON'T PROMISE A
PATH THAT DOESN'T EXIST") and `lib/leads/stage-editing.ts:6` document the hole.

### The bug that print exposes

The report came with five lines "Orders · /orders" on the screen. These are not duplicates:
`uniq_crm_pipelines_org_slug` is `UNIQUE (organization_id, slug)`, so five lines
with the same slug there are **five different organizations**.

The cause is `app/app/kanban/page.tsx:11-15` — the query does not filter `organization_id`
and trusts only RLS, but `crm_pipelines_select` releases all user orgs
(`organization_id in fn_user_org_ids()`) and releases *everything* to
`fn_is_platform_admin()`. The sister screen (`settings/tenant/pipelines/page.tsx:37`)
filters by `activeOrg.orgId` and does not suffer from this.

**RLS responds "can you see?"; the screen needs to respond "do you want to see it now?".** They are
different questions, which is why CLAUDE.md requires an explicit filter
`organization_id` even with RLS on.

### What does "delete a pipeline" really mean?

Three dependencies, two of them invisible to anyone who just looks at the table:

| Dependent | Bond | Effect of a `DELETE` |
|---|---|---|
| `crm_leads.pipeline_id` | FK `ON DELETE RESTRICT` | the database refuses — pipeline with deal doesn’t go through |
| `crm_stages.pipeline_id` | FK `ON DELETE CASCADE` | steps disappear together (correct) |
| `webhook_sources.default_pipeline_id` | FK `ON DELETE CASCADE` | **webhook source is silently deleted** — public customer form stops receiving leads |
| `automation_rules.actions[].config.pipeline_id` | **jsonb, without FK** | the rule continues to exist pointing to nothing and fails at runtime |

That's why the default operation is **archive**, not delete.

## Decisions

| Decision | Choose | Why |
|---|---|---|
| Where management lives | On the screen itself `/app/kanban` | it is where the lack is felt; Settings › Funnels follows as deep config (steps, vocabulary, agent mapping), without duplication |
| Removal | Always archive; delete once and for all if it has never been used | archiving preserves history and is reversible; delete only when 0 businesses, non-standard, 0 webhooks and 0 rules — the "I created it by accident" case |
| Reordering | Arrows ↑↓ | same interaction as steps (`vizinhoAoMover` + `midpoint`), accessible via keyboard, testable without simulating drag, zero new dependencies |
| New pipeline is born with | 4 neutral stages: New · In Progress · Gained (`is_won`) · Lost (`is_lost`) | pipeline without step is dead frame (Live System), and without gain step `/leads/[id]/win` responds 422 `pipeline_no_won_stage`. Neutral, renameable names on the existing screen |

## Architecture: symmetry with the floor below

Stage management has already set the standard for this house. I reproduce one level higher,
reusing what is already generic instead of inventing new architecture.

| Layer | Steps (exists) | Funnels (new) |
|---|---|---|
| Pure Core Tested | `lib/leads/stage-editing.ts` | `lib/pipelines/pipeline-editing.ts` |
| Leitura compartilhada | `app/api/v1/pipelines/[id]/stages/_funil.ts` | `app/api/v1/pipelines/_pipelines.ts` |
| Rotas REST manager+ | `.../stages` + `.../stages/[stageId]` | `POST /api/v1/pipelines` · `PATCH`/`DELETE` em `/[id]` |
| Hooks react-query | `hooks/pipelines/useStages.ts` | `hooks/pipelines/usePipelines.ts` |
| UI | `_stages.tsx` | `app/app/kanban/_client.tsx` |
| Audit | `pipeline.stage_*` | `pipeline.created` · `pipeline.updated` · `pipeline.archived` · `pipeline.deleted` |

Direct reuse, without rewriting: `slugDeNome()` and name normalization that doubles
accent (`chaveDeNome` — "Pos-sales" ≡ "After-sales"), and `midpoint()` of
`lib/kanban/fractional-indexing`, which is already the board position engine.

**No migration.** All required columns exist and
`crm_pipelines_manager_write` already authorizes manager+. The work is entirely
application.

### `lib/pipelines/pipeline-editing.ts` — the rules, no database

Pure, tested functions that return `{ok:true}` or `{ok:false, erro}` with text
in Portuguese citing the **name** of the pipeline (never the Postgres code):

- `validarNomeDeFunil(nome, funis, funilId)` — duplicate refusal for the key that
doubles accent; `funilId` avoids collision with itself when renaming.
- `validarArquivamento(funil, deps)` — refuses when:
  - is the **last active pipeline** of the org (Kanban would be left without a board);
  - is the **default** (`uniq_crm_pipelines_org_default` is a partial index: choose another one first);
  - is target of active **webhook source** — names the source;
  - is target of active **automation rule** — name the rule.
pipeline with business **archives** (disappears from the board, history intact), notifying how many.
- `podeExcluirDeVez(funil, deps)` — just with 0 deals, 0 webhooks, 0 rules and no
being the default.
- `updatesDePadrao(funis, novoId)` — releases the `is_default` of the previous one **before**
mark the new one. The single index is immediate, not deferrable; the reverse order is a
`23505` raw in the user's face. Same format as `updatesDeMarcacao` for steps.

### Route contract

Todas: session per cookie, `requireRole("manager")`, `organization_id` from JWT
(**never** from the body), Zod in the body, `audit()` fire-and-forget, and reinterpretation of the database
in the response (the screen shows what the database has, not what was requested).

```
POST   /api/v1/pipelines            { name, description? }        → 201 { pipelines: [...] }
PATCH  /api/v1/pipelines/[id]       { name?, description?,
                                      is_default?, depois_de? }   → 200 { pipelines: [...] }
DELETE /api/v1/pipelines/[id]       ?definitivo=1 (opcional)      → 200 { pipelines: [...] }
```

**No new reading routes, and that's not savings — that's correction.**
The existing `GET /api/v1/pipelines` requires `manager` (`route.ts:17`), but
`/app/kanban` is open to any authenticated role: a `agent` that rereads the
list there would take 403 and be left without a table. The list continues to come from the Server
Component (RLS-scoped, paper not crossed out) and, after each mutation, the screen
calls `router.refresh()`. A single source of truth, and the paper that can read
remains different from the paper you can write on. Routes return the reread list
Even so — it's the convention of step routes and what the tests check.

`depois_de` is the neighbor **from above** (`null` = first on the list) — same contract
of the step PATCH, so the screen does not need to know what a fraction of `position` is.

`DELETE` without `definitivo` files. With `definitivo=1`, exclude — and only pass if
`podeExcluirDeVez` leave; otherwise it responds 422 explaining which dependency
barrou.

**Creation is two writings, and the second cannot fail in silence.** The `POST`
insert the pipeline and then the 4 steps; if the steps fail, it **deletes the pipeline
newly created** (which doesn't have a business yet, so `RESTRICT` doesn't get in the way) and
responds error. Without this compensation, a network error would leave an empty pipeline —
picture without a column, the dead state that the doctrine of the Living System prohibits. THE
correct-by-construction alternative would be a transactional RPC, which would cost
migration + appendix in the baseline + MANIFEST to cover a case that compensation
resolves in three lines.

### UI: `/app/kanban` vira gerenciadora

The page remains Server Component (initial search with org filter), and the list becomes
client component for mutations:

```
┌ Pipelines ─────────────────────────────── [+ Novo funil] ┐
│  ↑↓  Pedidos          Padrão              ⋯    → abrir   │
│  ↑↓  Clínica                              ⋯    → abrir   │
│         ⋯ = renomear · tornar padrão · arquivar          │
└──────────────────────────────────────────────────────────┘
```

- Clicking on the body of the line continues to open the board — the path that already exists does not change.
- **Writing controls are only rendered for manager+.** The page resolves the
paper and pass `podeGerenciar`, like `podeEditarConfig` does in Settings ›
  Funis: hiding what the route would refuse is honesty, not new permission. Who is it
`viewer` or `agent` sees your org's list and opens the board, like today.
- Rename is inline (same pattern as steps), not modal.
- Arquivar asks for confirmation and shows the refusal **explained** when there is a dependency.
- Empty state: instead of the current text that says "Go to Settings" (ping pong
closed, reported at `_client.tsx:50`), the button **creates the first pipeline right there**.

### Scope correction by organization

`app/app/kanban/page.tsx` passa a resolver a org ativa (`requireAuth` +
`resolveActiveOrg`, like the settings screen) and filter `.eq("organization_id",
activeOrg.orgId)`. It's the same filter that new routes apply, so list and
writing come to agree on what "my pipeline" is.

## Living System Checklist

- **Input and output:** pipeline is born from the screen and onboarding; comes out on the board, in the selector
of webhooks, automation rules and agent mapping.
- **Log:** four new audit actions at `lib/audit/actions.ts`.
- **Appears on the screen:** is the feature itself.
- **Anti-death:** new pipeline is born with stages (never empty frame); it's never possible
running out of an active pipeline or earning stage.
- **Living map:** `docs/architecture/` gains the screen → routes → `crm_pipelines` edge.

## Proof plan (DoD 3, 4, 5, 12)

1. **Pure core unit** — `lib/pipelines/pipeline-editing.test.ts`: duplicate with
accent, last pipeline, default pipeline, webhook dependency, rule dependency,
order of pattern updates.
2. **Routes unit** — in the `route.test.ts` pattern already used by stage routes:
403 without manager, 422 in refusals, audit issued, POST compensation.
3. **E2E Playwright via screen** (`tests/e2e/pipelines-management.spec.ts`): create → open
new board → rename → reorder → make default → archive → check refusal
of the last pipeline. Screenshot at `evidence/`.
4. **Scope by org** — test that proves that the list only shows the active org (the print bug).

## Out of scope

- Duplicate pipeline / templates by niche (clinic, real estate). The new pipeline is born
neutral; Choosing a model is its own feature.
- Edit `vocabulary`/`custom fields` from here — continued in Settings › Funnels, admin-only.
- Unarchive via screen: `is_archived` returns to `false` via SQL. Come in if asked.
- Reordenar arrastando.
