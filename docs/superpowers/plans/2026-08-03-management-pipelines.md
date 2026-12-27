# pipeline Management — implementation plan

> Spec: `docs/superpowers/specs/2026-08-03-management-pipelines-design.md`.
> **inline** execution in this session (TDD, commit per task). Branch `feat/gestao-funis`,
> worktree `~/DeskcommCRM-funis`, base `origin/main@5a8f4a7`.

**Goal:** give user create, rename, reorder, default elect and archive funnels
through the Kanban screen — and make this screen show only the active organization.

**Architecture:** tested pure core → REST manager+ routes with audit → debugging hooks
mutation → UI. Symmetry with step management, reusing `slugDeNome`, the
name that doubles accent and the `midpoint` of fractional indexing. No migration.

**Stack:** Next.js 16 App Router · Zod · Supabase (RLS) · TanStack Query · Vitest · Playwright.

## Global Constraints

- `organization_id` comes **always** from the JWT (`requireRole`), never from the body.
- All mutation route: `requireRole("manager")` + Zod + `audit()` + database reread.
- Refusal in Portuguese citing the **name** of the pipeline; text from Postgres only in `details`.
- No migrations: `position`, `is_archived`, `is_default`, `description` already exist.
- No new reading route (the existing `GET` is manager+; the screen reads via Server Component).
- Without `console.log`. `pnpm typecheck` and `pnpm lint` reset before each commit.

## File structure

| Archive | Responsibility |
|---|---|
| `lib/pipelines/pipeline-editing.ts` **(create)** | the rules, no database: name, archiving, deletion, pattern change, initial steps |
| `lib/pipelines/pipeline-editing.test.ts` **(create)** | pure core unit |
| `lib/leads/stage-editing.ts` **(modify)** | `slugDeNome` gets parameterizable fallback root |
| `app/api/v1/pipelines/_pipelines.ts` **(create)** | reading shared by the 3 routes + database conflict translation |
| `app/api/v1/pipelines/route.ts` **(modificar)** | ganha `POST` |
| `app/api/v1/pipelines/[id]/route.ts` **(create)** | `PATCH` and `DELETE` |
| `lib/audit/actions.ts` **(modify)** | 4 new actions |
| `hooks/pipelines/usePipelines.ts` **(create)** | mutations + `router.refresh()` |
| `app/app/kanban/page.tsx` **(modify)** | scope by active org + role |
| `app/app/kanban/_client.tsx` **(create)** | the manageable list |
| `tests/e2e/pipelines-management.spec.ts` **(create)** | journey through the screen |

---

### Task 1 — Pure rules core

**Files:** create `lib/pipelines/pipeline-editing.ts` + `.test.ts`; modify `lib/leads/stage-editing.ts`.

**Produces** (what the following tasks consume):

```ts
export interface FunilEditavel {
  id: string; name: string; slug: string;
  position: number; is_default: boolean; is_archived: boolean;
}
/** O que amarra o funil ao resto do sistema, contado ANTES de arquivar/excluir. */
export interface DependenciasDoFunil {
  negocios: number;          // crm_leads apontando para o funil
  fontesDeWebhook: string[]; // nomes das webhook_sources com este destino padrão
  regrasAtivas: string[];    // nomes das automation_rules ativas que movem card para cá
}
export type Resultado = { ok: true } | { ok: false; erro: string };

export function validarNomeDeFunil(nome: string, funis: FunilEditavel[], funilId: string | null): Resultado;
export function validarArquivamento(funis: FunilEditavel[], funilId: string, deps: DependenciasDoFunil): Resultado;
export function podeExcluirDeVez(funis: FunilEditavel[], funilId: string, deps: DependenciasDoFunil): Resultado;

export interface UpdateDePadrao { pipelineId: string; patch: { is_default: boolean } }
/** Libera o padrão anterior ANTES de marcar o novo (índice único imediato). */
export function updatesDePadrao(funis: FunilEditavel[], novoId: string): UpdateDePadrao[];

/** Regras cujo `actions[].config.pipeline_id` cita o funil — o jsonb não tem FK. */
export interface RegraDeAutomacao { name: string; is_active: boolean; actions: unknown }
export function regrasQueApontamPara(regras: RegraDeAutomacao[], pipelineId: string): string[];

/** Um funil sem etapa é quadro morto; sem etapa de ganho, `/win` responde 422. */
export const ETAPAS_INICIAIS: ReadonlyArray<{ name: string; slug: string; is_won: boolean; is_lost: boolean }>;
```

At `stage-editing.ts`, `slugDeNome` now accepts the fallback root:
`slugDeNome(nome, slugsExistentes = [], raizPadrao = "etapa")` — backwards compatible,
and prevents a pipeline named "🎉" from becoming the slug `etapa`.

- [ ] **1.1** Write `pipeline-editing.test.ts` covering: duplicate name doubling accent
("After-sales" ≡ "After-sales"); renaming to one's own name is accepted; refusal of the last
active pipeline; refusal of the standard pipeline; opt-out by webhook source (naming it); refusal
by active rule (naming it); **inactive** rule does not bar; filing with business is
permitted; `podeExcluirDeVez` only with everything reset; `updatesDePadrao` issues release
before appointment; `regrasQueApontamPara` ignores action of another type and malformed jsonb.
- [ ] **1.2** Run: `pnpm vitest run lib/pipelines` → FAILURE (module does not exist).
- [ ] **1.3** Implement `pipeline-editing.ts` and the new `slugDeNome` parameter.
- [ ] **1.4** Run again → PASS. Run `pnpm vitest run lib/leads` (did not regress).
- [ ] **1.5** `pnpm typecheck && pnpm lint` → zerados. Commit.

---

### Task 2 — REST Routes

**Files:** create `app/api/v1/pipelines/_pipelines.ts` and `app/api/v1/pipelines/[id]/route.ts`;
modificar `app/api/v1/pipelines/route.ts` e `lib/audit/actions.ts`;
create `app/api/v1/pipelines/route.test.ts` and `app/api/v1/pipelines/[id]/route.test.ts`.

**Consumes:** everything from Task 1.
**Produces:** the 3 spec endpoints.

`_funis.ts` exposes:
```ts
lerFunis(supabase, orgId): Promise<FunilEditavel[]>           // inclui arquivados (slug é único global)
lerDependencias(supabase, orgId, pipelineId): Promise<DependenciasDoFunil>
corpo(funis): { pipelines: Array<{id,name,slug,description,position,is_default}> }  // só ativos
conflitoDoBanco(erro, nomeDoFunil, requestId)                // 23505/23514 → 409 em português
```

`lib/audit/actions.ts` wins `"pipeline.created" | "pipeline.updated" | "pipeline.archived" | "pipeline.deleted"`.

- [ ] **2.1** Route tests in the neighbors' pattern (`stages/route.test.ts`): 403 without
manager; 422 in core refusals; 201 in POST with the 4 steps created; **compensation**
(step insertion failure → pipeline deleted, error response); PATCH from `depois_de`
recalculate `position`; PATCH from `is_default` releases the previous one first; DELETE files;
`?definitivo=1` only passes with zero dependencies; audit issued in each case.
- [ ] **2.2** Run → FAIL.
- [ ] **2.3** Implement `_funis.ts`, `POST`, `PATCH`, `DELETE` and the audit actions.
- [ ] **2.4** Rotate → PASS.
- [ ] **2.5** `pnpm typecheck && pnpm lint`. Commit.

---

### Task 3 — The screen

**Files:** modify `app/app/kanban/page.tsx`; create `app/app/kanban/_client.tsx` and
`hooks/pipelines/usePipelines.ts`.

**Consumes:** the Task 2 endpoints.

`page.tsx`: `requireAuth` + `resolveActiveOrg` (redirect `/app` without org), filter
`.eq("organization_id", activeOrg.orgId)`, e `podeGerenciar = is_platform_admin ||
ROLE_RANK[role] >= ROLE_RANK.manager` passado ao client.

`_client.tsx`: list with arrows ↑↓ (`vizinhoAoMover` in direction: up = `funis[i-2]?.id ?? null`),
inline rename, menu with "make default" and "archive", confirmation dialog that shows the
refusal explained, and empty state with button that creates the first pipeline. `data-testid` in everything
that the e2e drives. Writing controls only when `podeGerenciar`.

- [ ] **3.1** Rewrite `page.tsx` scoped by org + role.
- [ ] **3.2** Create the hook (mutations with `router.refresh()` in `onSettled`).
- [ ] **3.3** Create `_client.tsx`.
- [ ] **3.4** `pnpm typecheck && pnpm lint`. Commit.

---

### Task 4 — Screen Test (DoD 12)

**Files:** create `tests/e2e/pipelines-management.spec.ts`.

Ambiente fresco estilo VPS: `baseline.sql` + `bootstrap-owner.ts`, `next build && next start`
(never `next dev`), worktree with real `node_modules`.

- [ ] **4.1** Spec: login → `/app/kanban` → **the list only shows the active org** (the print bug)
→ create "Clinic" → open the board and see the 4 columns → rename → up/down →
make default → archive (disappears from list) → try to archive the last one (refusal explained).
- [ ] **4.2** Run e2e. Screenshots at `.superpowers/evidence/`.
- [ ] **4.3** Commit with evidence.

---

### Task 5 — Fechamento

- [ ] **5.1** Live map: `docs/architecture/deskcomm-system.architecture.json` wins the piece
with ≥2 edges (screen → routes → `crm_pipelines`).
- [ ] **5.2** `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm test:db` — os quatro
      green, without `| tail` (masks the exit code).
- [ ] **5.3** Update `docs/testing/user-journey-map.md` with the new journey.
- [ ] **5.4** Final commit and report to Rafael.

## Self-review of the plan

- **Spec coverage:** create (T2/T3) · rename (T2/T3) · reorder (T2/T3) · pattern
  (T1/T2/T3) · archive (T1/T2/T3) · permanently delete (T1/T2) · per-org scope (T3/T4) ·
4 initial stages (T1/T2) · compensation (T2) · audit (T2) · Living System (T5). No gap.
- **Tipos:** `FunilEditavel`, `DependenciasDoFunil`, `Resultado`, `UpdateDePadrao` e
`ETAPAS_INICIAIS` are defined in T1 and cited with the same name in T2/T3.
- **No placeholder:** every step names actual file and command.
