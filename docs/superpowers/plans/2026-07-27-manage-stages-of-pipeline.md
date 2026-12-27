# Manage pipeline stages — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`).

**Goal:** the business owner can set up his pipeline — rename, create, reorder and archive stages, and say which is the closing and losing stages — without asking for help from those who installed the system.

**Why it exists:** Today **no product screen writes `crm_stages`**. The trigger `trg_seed_default_pipeline_for_org` (`baseline.sql:684`) seeds an "Orders" pipeline with eight steps of **e-commerce** in every organization created — then a clinic opens the system and sees *"Abandoned cart", "Awaiting payment", "In separation", "After-sale"*. She can't fix it. And the mapping screen (delivered on 2026-07-27) has two lines — «customer closed» and «customer gave up» — that respond *"whoever set up the pipeline needs to mark the earning stage"*, pointing to a configuration that doesn't exist anywhere.

**Scope, and why in this order:** This plan covers **the steps**, not creating funnels. Creating a second pipeline without being able to assemble its steps delivers an empty shell; and the seeded pipeline already exists in every organization, so editing it solves the pain for those who installed it today. pipeline creation is the natural continuation, and it gets simpler after this.

**Architecture:** a new section in `app/app/settings/tenant/pipelines` (the same screen that has already been mapped), with one REST route per operation. The business rules are in a pure testable layer (`lib/leads/stage-editing.ts`), in the same design that `lib/leads/agent-mapping.ts` proved to work: **validate before the database**, because a raw constraint error is incomprehensible to anyone who doesn't program.

**Tech Stack:** Next.js 16 App Router · TypeScript strict · Supabase (RLS) · Zod · shadcn/ui · `midpoint()` from `lib/kanban/fractional-indexing.ts`

## Global Constraints

**The six database rules that the entire feature must respect.** These are not suggestions — they are indexes and FKs that already exist, and each one becomes screen behavior:

1. **`crm_leads_stage_id_fkey ... ON DELETE RESTRICT`** — a step with business **cannot be deleted**. That's why the operation is *archive*, never *delete*, and archiving needs to say where the business goes.
2. **`uniq_crm_stages_pipeline_won`** and **`uniq_crm_stages_pipeline_lost`** (partial indices, `where is_won/is_lost and not is_archived`) — **at most ONE** gain and ONE loss stage per pipeline. Marking a new one requires unmarking the old one, and **the order matters**: unmark it before marking it, otherwise the index will refuse it. This is exactly the lesson of the mapping feature — there the same error would generate a raw `23505` in the user's face.
3. **`uniq_crm_stages_pipeline_slug`** — `slug` is unique per pipeline. Renaming has to decide what to do with the slug (see Task 1).
4. **`crm_stages_hint_coerente_com_won_lost`** (migration 0084) — step marked as won only accepts the agent's “customer closed” step, and vice versa. **Unchecking the gain of a step that represents that step violates CHECK.**
5. **`crm_stages_agent_stage_hint_check`** — `agent_stage_hint` closed vocabulary.
6. **`position numeric`** — reordering by *fractional indexing*, with `midpoint()` (exists on both sides: `lib/kanban/fractional-indexing.ts:7` and the SQL function in `baseline.sql:879`). **Never `int`**, never renumber the entire list.

**Additionally:**
- `organization_id` from JWT, never from the body. `requireRole` — **manager** role (even from the mapping screen and panel, so the cycle doesn't break due to permission: it's already happened).
- Zod on every input. `ok()`/`fail()` — and `ok()` **already enveloped in `{data}`**; `ok({data:x})` is double-nest and is defect.
- Audit on every mutation.
- **Zero jargon on screen:** never "stage", "slug", "pipeline", "position", "is_won". The vocabulary fixed by the two previous screens is **"pipeline stage"** and **"service step"**.
- Without `console.log`. Exit code captured directly, never by `| tail`.

---

## File structure

| Archive | Responsibility |
|---|---|
| `lib/leads/stage-editing.ts` | Pure rules: validate rename/create/archive/mark, and calculate the order of `UPDATE`s when the gain/loss mark changes ownership |
| `app/api/v1/pipelines/[id]/stages/route.ts` | `POST` cria etapa |
| `app/api/v1/pipelines/[id]/stages/[stageId]/route.ts` | `PATCH` rename / mark gain-loss / reorder · `DELETE` archive (with business destination) |
| `app/app/settings/tenant/pipelines/_stages.tsx` | The steps section |
| `hooks/pipelines/useStages.ts` | Reading and mutations (`hooks/pipelines/useAgentMapping.ts` template) |

---

### Task 1: Pure step editing rules

**Files:** Create `lib/leads/stage-editing.ts` · Test `lib/leads/stage-editing.test.ts`

**Interfaces:**
- Consumes: `LEAD_STAGES` and `ROTULO_DO_PASSO` of `@/lib/leads/agent-mapping` (reuse — **do not create a second translation of the steps**); `midpoint` from `@/lib/kanban/fractional-indexing`.
- Produces: `validarNomeDeEtapa`, `slugDeNome`, `validarMarcacao`, `updatesDeMarcacao`, `posicaoEntre`, `validarArquivamento`.

- [ ] **Step 1: Write the tests that fail**

```ts
import { describe, expect, it } from 'vitest';
import {
  validarNomeDeEtapa, slugDeNome, validarMarcacao, updatesDeMarcacao,
  posicaoEntre, validarArquivamento,
} from './stage-editing';

const etapas = [
  { id: 'e1', name: 'Novo',     slug: 'novo',     position: 1000, is_won: false, is_lost: false, is_archived: false, agent_stage_hint: null },
  { id: 'e2', name: 'Proposta', slug: 'proposta', position: 2000, is_won: false, is_lost: false, is_archived: false, agent_stage_hint: 'negotiating' },
  { id: 'e3', name: 'Fechado',  slug: 'fechado',  position: 3000, is_won: true,  is_lost: false, is_archived: false, agent_stage_hint: 'won' },
];

describe('validarNomeDeEtapa', () => {
  it('recusa nome vazio e nome só de espaços', () => {
    expect(validarNomeDeEtapa('', etapas, null).ok).toBe(false);
    expect(validarNomeDeEtapa('   ', etapas, null).ok).toBe(false);
  });

  it('recusa nome repetido no mesmo funil, citando o nome', () => {
    const r = validarNomeDeEtapa('Proposta', etapas, null);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/Proposta/);
  });

  it('aceita o próprio nome ao renomear (não colide consigo mesma)', () => {
    expect(validarNomeDeEtapa('Proposta', etapas, 'e2').ok).toBe(true);
  });

  it('compara ignorando caixa e espaços nas pontas — "  proposta " colide', () => {
    // Sem isto o usuário cria duas etapas que ele lê como a mesma.
    expect(validarNomeDeEtapa('  proposta ', etapas, null).ok).toBe(false);
  });
});

describe('slugDeNome', () => {
  it('gera slug estável a partir do nome', () => {
    expect(slugDeNome('Em negociação')).toBe('em_negociacao');
    expect(slugDeNome('Pós-venda!')).toBe('pos_venda');
  });

  it('desempata acrescentando sufixo quando o slug já existe', () => {
    // "Pós venda" e "Pós-venda" viram o mesmo slug; o índice único recusaria.
    expect(slugDeNome('Pós venda', ['pos_venda'])).toBe('pos_venda_2');
  });

  it('nunca devolve slug vazio', () => {
    // Nome só de emoji/pontuação não pode virar slug '' e violar o índice.
    expect(slugDeNome('🎯').length).toBeGreaterThan(0);
  });
});

describe('validarMarcacao', () => {
  it('recusa desmarcar ganho de etapa que representa o passo "cliente fechou"', () => {
    // O CHECK crm_stages_hint_coerente_com_won_lost proibiria, com erro cru.
    const r = validarMarcacao(etapas, 'e3', { is_won: false });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/Fechado/);
  });

  it('recusa marcar como ganho uma etapa que já representa outro passo', () => {
    const r = validarMarcacao(etapas, 'e2', { is_won: true });
    expect(r.ok).toBe(false);
  });

  it('aceita mover a marcação de ganho para uma etapa livre', () => {
    expect(validarMarcacao(etapas, 'e1', { is_won: true }).ok).toBe(true);
  });

  it('recusa marcar a mesma etapa como ganho E perda', () => {
    expect(validarMarcacao(etapas, 'e1', { is_won: true, is_lost: true }).ok).toBe(false);
  });
});

describe('updatesDeMarcacao', () => {
  it('DESMARCA a antiga antes de marcar a nova — o índice único é imediato', () => {
    const ups = updatesDeMarcacao(etapas, 'e1', { is_won: true });
    expect(ups[0]).toEqual({ stageId: 'e3', patch: { is_won: false } });
    expect(ups[1]).toEqual({ stageId: 'e1', patch: { is_won: true } });
    expect(ups).toHaveLength(2);
  });

  it('não emite update nenhum quando a marcação já é a desejada', () => {
    expect(updatesDeMarcacao(etapas, 'e3', { is_won: true })).toEqual([]);
  });
});

describe('posicaoEntre', () => {
  it('devolve o meio entre as duas vizinhas', () => {
    expect(posicaoEntre(1000, 2000)).toBe(1500);
  });

  it('aceita as pontas da lista', () => {
    expect(posicaoEntre(null, 1000)).toBeLessThan(1000);
    expect(posicaoEntre(3000, null)).toBeGreaterThan(3000);
  });
});

describe('validarArquivamento', () => {
  it('exige destino quando a etapa tem negócios', () => {
    const r = validarArquivamento(etapas, 'e2', { negocios: 7, destinoId: null });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erro).toMatch(/7/);
  });

  it('dispensa destino quando a etapa está vazia', () => {
    expect(validarArquivamento(etapas, 'e2', { negocios: 0, destinoId: null }).ok).toBe(true);
  });

  it('recusa destino igual à própria etapa', () => {
    expect(validarArquivamento(etapas, 'e2', { negocios: 3, destinoId: 'e2' }).ok).toBe(false);
  });

  it('recusa arquivar a ÚLTIMA etapa do funil', () => {
    // Funil sem etapa nenhuma não recebe negócio novo e some do board.
    const so = [etapas[0]!];
    expect(validarArquivamento(so, 'e1', { negocios: 0, destinoId: null }).ok).toBe(false);
  });
});
```

- [ ] **Step 2: Rodar e ver falhar** — `npx vitest run lib/leads/stage-editing.test.ts` → FAIL ("Cannot find module").

- [ ] **Step 3: Implement.** Two decisions that the test fixes and that you should not reverse:
  - **The `slug` DOES NOT change when renaming.** It is a technical key with a unique index; changing it on rename would break any external reference and force collision handling with each text edit. The name is what the user sees; the slug is born with the stage and dies with it. Write this in the header.
  - **Error messages are screen text** — business owner's Portuguese, citing the **name** of the step, never the id or name of the constraint.

- [ ] **Step 4: Spin and watch** — 18/18.

- [ ] **Step 5: Sabotage each rule**, one at a time, **confirming from `grep` that the mangling entered the file before reading the result**. Prefer non-explosive mutations (remove a `push`, extend a condition, reverse an order): sabotage that red by `TypeError` only proves that the line executes.

- [ ] **Step 6: Commit** — `feat(funil): regras puras da edicao de etapas`

---

### Task 2: Steps API

**Files:** Create `app/api/v1/pipelines/[id]/stages/route.ts` e `.../[stageId]/route.ts` · Testes ao lado

**Interfaces:**
- Consumes: the six functions of Task 1; `requireRole`, `ok`/`fail`, `createClient` of `@/lib/supabase/server`.
- Produces: `POST /stages` (creates) · `PATCH /stages/[stageId]` (renames, flags, reorders) · `DELETE /stages/[stageId]` (archives with a destination).

- [ ] **Step 1: Write the tests that fail.** Mandatory coverage, and the first one is what matters most:
  - **Step from ANOTHER organization → 404, and no `UPDATE` issued.** It is not enough to assert the status: prove that the database was not touched. Use a stunt double who **actually applies the filters** — a landline stunt double would let this test pass even with the `organization_id` filter removed from the route, and then it would appear to protect without protecting.
  - Role below manager → 403, **asserting the required role** (`expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager")`) in a path with auth OK. A test that mocks the check to fail always passes with any paper.
  - Marking moving from owner → **the two `UPDATE`s in sequence, unmark first**, measured with actual gap between start and end (parallel execution would produce both starts before the first end).
  - Archive step with business without destination → 422 with the count in the message.
  - Archive with destination → deals change stages **before** the stage is archived.
  - `23505` of the single index → 409 with a sentence in Portuguese, **also asserting `not.toContain("unique")`**: without this half, a 500 returning the raw message from Postgres would also contain the name of the step and would pass.

- [ ] **Step 2: Run and watch fail.**

- [ ] **Step 3: Implementar.** Regras:
  - Validate **before** touching the database. Constraints are a safety net, not a first line.
  - Apply the `UPDATE`s **in sequence**, in the order that Task 1 returns. Parallelizing reintroduces the collision with the unique index.
  - When filing with destination: **move deals first, file later**. The reverse order would leave deals pointing to the archived stage if the second write failed.
  - Audit: `pipeline.stage_created`, `pipeline.stage_updated`, `pipeline.stage_archived`.

- [ ] **Step 4: Rotate and watch it pass.**

- [ ] **Step 5: Prove against the real database.** In a test pipeline created for this: create stage, rename, move the gain marking from one stage to another **in a single request** (this is the case that the single index punishes), archive with destination checking that the business has progressed. **Measure database declines, don't assert them** — try marking two steps as outside wins and capturing the error code. Turn off the test pipeline and confirm the before/after counts.

- [ ] **Step 6: Commit** — `feat(funil): API de criacao, edicao e arquivamento de etapas`

---

### Task 3: The steps screen

**Files:** Create `app/app/settings/tenant/pipelines/_stages.tsx` e `hooks/pipelines/useStages.ts` · Modify `_client.tsx`

- [ ] **Step 1: The hook**, along the lines of `hooks/pipelines/useAgentMapping.ts` (react-query + `apiClient`). **After any server error, re-read** before letting the user try again — there is no optimistic competition, and two tab edits generate "last one wins".

- [ ] **Step 2: The section.** A list of the steps in pipeline order, each line with: the name (editable in place), a selector for "this is the close/loss/neither step", and the archive action. Another add step button at the end.

Mandatory texts, because they are what makes the screen self-explanatory:

> Top: *"These are the columns on your board, in the order the customer progresses. You can rename, create, reorder and archive."*

> When marking closure: *"Only one step can be closing. Checking this deselects «{name of current}»."* — show the name, not a generic warning.

> When archiving step with deals: *"{N} deals are in this step. Where do they go?"* with the selector. **Never offer to archive and lose track.**

**Rules of behavior:**
- **Step that represents an agent step cannot have the closing marking removed** — the screen explains it by citing the step and **offers the link to the mapping screen**, which is where the link is broken. The two screens reference each other.
- **The last stage of the pipeline cannot be archived** — explain why (the pipeline would have no columns at all), do not disable mute.
- Rename saves on confirmation (Enter or blur), not on each keystroke.
- Reorder by dragging; If dragging doesn't fit into the time for this task, **up/down buttons solve the problem and are honest** — better a simple interaction that works than half-hearted dragging.

- [ ] **Step 3: Connect the two ends.** The line «customer closed» / «customer gave up` on the mapping screen today says *"Whoever set up the pipeline needs to mark the gain stage"*. Now **link to this section**. This is what closes the second cycle: the mapping points out the lack, this screen resolves it.

- [ ] **Step 4: Typecheck and lint** — 0 in both.

- [ ] **Step 5: Test on the screen, clicking (gate).** Production server, login as **manager**. Try it: rename a step and see it persist after reloading; create a new stage and see it at the end; move the closing marking from one stage to another and **check on the bench** that only one was marked; archive a stage with business choosing destination and check how the business progressed; try to uncheck the closing of a step linked to an agent step and see the explanation **with the link working**. Measure the front using a tool (`getBoundingClientRect`), never by eye. **Restore the pipeline to its initial state** and confirm by consultation.

**RATE THE EXPERIENCE, and this is gate:** can a clinic owner who opened the system and saw "Abandoned Cart" transform this into her pipeline alone? Does she understand what the “closing step” is? Any “no” becomes a correction **before** reporting.

- [ ] **Step 6: Commit** — `feat(funil): tela de gerenciamento das etapas`

---

### Task 4: Fechamento

- [ ] **Step 1: Live map** — `docs/architecture/agent-turn.workflow.json` (the tracked one; **do not touch** `deskcomm-system.*` nor `flywheel-proposal.*`, which are untracked from another session). The screen has at least 2 edges, and one has to be `tela de etapas → mapa do funil` — the two complement each other. Run the validator and re-render the HTML.

- [ ] **Step 2: Proof of the complete cycle, which is the reason the feature exists.** In a **newly created** organization (the trigger sows "Orders" with e-commerce names): rename the steps to the vocabulary of a clinic, mark the closing step, map the agent's steps on the mapping screen, and prove that the agent moves the card to the step you named. **Declare the path of each statement** — "I called the function that the shift calls, with the real pool" and "I went through HTTP with session" are different things. Delete the test organization and confirm the counts.

- [ ] **Step 3: Final check** — `npm run typecheck`, `npm run lint`, `npx vitest run`, `npm run test:db`, `npm run build`, each with exit code captured directly.

- [ ] **Step 4: Handoff** updated, also recording what was left out (below).

---

## Out of scope, with reason stated

**Creation and archiving of FUNIS.** The trigger ensures that every organization is born with one, and editing its steps solves the pain for those who installed it today. A second pipeline only makes sense for those who have already mastered the first — and after this feature it is almost free, because the difficult half (steps) already exists. It is the natural continuation.

**pipeline Vocabulary** (`crm_pipelines.vocabulary`, which renames "lead/deal/gain/lost"). There is already an editor, currently restricted to admin. Touching it together would mix two conversations on the same screen.

**Suggest stage names by niche** ("clinic: Assessment, Budget, Scheduled"). Tempting and dangerous: it's the same guesswork that `lib/leads/agent-stage-sync.ts`'s header prohibits. If it happens one day, it has to be a **suggestion that the user confirms**, never automatic application — and it is an onboarding feature, not a configuration feature.
