# Agent pipeline mapping — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`).

**Goal:** give the business owner a screen to tell **which stage of his pipeline the agent places the customer** at each step of the service — a configuration that currently only exists in databases and that no interface writes.

**Why it exists (and why now):** migration `0084` created `crm_stages.agent_stage_hint`, the bridge that translates the agent's 7 steps to the steps the tenant named. Phase 4 turned on this bridge in the turn, so **the agent already moves the card into production**. But the column is written today **only by test probes** — no product screen touches it. Result: the Evolution Panel shows the gap ("N service steps do not have a step that receives them") and the product **does not offer a place to fix it**. It's the only gap on the dead-end panel.

**Architecture:** one screen per pipeline that **inverts the shape of the bench**. In the database the relationship is `etapa → passo do agente` (one column in `crm_stages`); on the screen is `passo do agente → etapa`, which is the mental model of whoever configures it ("when the agent qualifies the customer, move the card to…"). Inversion also makes the single index natural: each step appears only once in the list, so it is impossible to request two destinations for the same step.

**Tech Stack:** Next.js 16 App Router · TypeScript strict · Supabase (RLS) · Zod · shadcn/ui

## Global Constraints

- **The column already exists.** No new migration, unless the review finds a real need — `0084` has already delivered the column, the unique partial index `uniq_crm_stages_pipeline_hint` and the two CHECKs.
- **The two CHECKs from the database are the source of truth and the UI has to respect them before recording:**
  1. closed vocabulary: `agent_stage_hint ∈ {new, contacted, qualifying, qualified, negotiating, won, lost}` or `null`;
  2. coherence with what already existed: `hint='won'` only in step with `is_won`; `hint='lost'` only in step with `is_lost`; and step marked `is_won`/`is_lost` cannot receive hints from another step. `is_won` **no** hint is still valid — that's how every clone starts.
- **`null` is a legitimate response, not an error.** A step without a step is a tenant decision ("I don't want the agent to touch the card here"), and the screen has to make this clear instead of treating it as a pending issue.
- `organization_id` from JWT, never from the body. `requireRole` — **manager** role (it is operation configuration, same pipeline ruler).
- Zod on every input. `ok()`/`fail()` of `lib/api/wrappers.ts`. Audit log on mutation.
- **Zero jargon on screen.** Never "hint", "stage", "lead_state", "mapping". The vocabulary that the Evolution Panel has already established: **"service step"** (what the agent does) and **"pipeline step"** (the tenant table column).
- Without `console.log`. Exit code captured directly, never by `| tail`.

---

## File structure

| Archive | Responsibility |
|---|---|
| `app/api/v1/pipelines/[id]/agent-mapping/route.ts` | `GET` devolve o mapeamento atual + as etapas do pipeline; `PUT` substitui o mapeamento inteiro |
| `lib/leads/agent-mapping.ts` | Pure rules: validate consistency with `is_won`/`is_lost` **before** the database, and translate `passo → etapa` to the `UPDATE`s of `crm_stages` |
| `app/app/settings/tenant/pipelines/_mapping.tsx` | The mapping section within the pipelines screen that already exists |
| `hooks/pipelines/useAgentMapping.ts` | Read + write (`hooks/ai/useRouters.ts` template) |

---

### Task 1: Regras puras do mapeamento

**Files:** Create `lib/leads/agent-mapping.ts` · Test `lib/leads/agent-mapping.test.ts`

**Interfaces:**
- Consumes: `LEAD_STAGES` from `@/lib/agent-engine/agent/lead-state` (tuple of the 7 steps).
- Produces: `validarMapeamento(entrada, etapas): ResultadoValidacao` e `diffParaUpdates(atual, desejado): Array<{stageId, hint}>`.

- [ ] **Step 1: Write the tests that fail**

```ts
import { describe, expect, it } from 'vitest';
import { validarMapeamento, diffParaUpdates } from './agent-mapping';

const etapas = [
  { id: 'e1', name: 'Novo',      is_won: false, is_lost: false, agent_stage_hint: null },
  { id: 'e2', name: 'Proposta',  is_won: false, is_lost: false, agent_stage_hint: 'negotiating' },
  { id: 'e3', name: 'Fechado',   is_won: true,  is_lost: false, agent_stage_hint: null },
  { id: 'e4', name: 'Perdido',   is_won: false, is_lost: true,  agent_stage_hint: null },
];

describe('validarMapeamento', () => {
  it('aceita passo sem etapa — é decisão legítima, não pendência', () => {
    const r = validarMapeamento({ new: 'e1', contacted: null }, etapas);
    expect(r.ok).toBe(true);
  });

  it('recusa "ganho" apontando para etapa que não é de ganho, citando a etapa', () => {
    const r = validarMapeamento({ won: 'e2' }, etapas);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erros[0]).toMatch(/Proposta/);
  });

  it('recusa etapa de ganho recebendo passo que não é "ganho"', () => {
    // O CHECK do banco proíbe nos DOIS sentidos: etapa is_won só aceita hint 'won'.
    const r = validarMapeamento({ qualifying: 'e3' }, etapas);
    expect(r.ok).toBe(false);
  });

  it('recusa a mesma etapa recebendo dois passos (o índice único do banco)', () => {
    const r = validarMapeamento({ new: 'e1', contacted: 'e1' }, etapas);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.erros[0]).toMatch(/Novo/);
  });

  it('recusa etapa que não é deste pipeline', () => {
    const r = validarMapeamento({ new: 'etapa-de-outro-funil' }, etapas);
    expect(r.ok).toBe(false);
  });
});

describe('diffParaUpdates', () => {
  it('só mexe no que mudou, e limpa o que saiu do mapa', () => {
    // 'negotiating' sai de e2 e vai para e1; nada mais muda.
    const ups = diffParaUpdates(etapas, { negotiating: 'e1' });
    expect(ups).toEqual(
      expect.arrayContaining([
        { stageId: 'e2', hint: null },
        { stageId: 'e1', hint: 'negotiating' },
      ]),
    );
    expect(ups).toHaveLength(2);
  });

  it('mapa idêntico não gera update nenhum', () => {
    expect(diffParaUpdates(etapas, { negotiating: 'e2' })).toEqual([]);
  });
});
```

- [ ] **Step 2: Rodar e ver falhar** — `npx vitest run lib/leads/agent-mapping.test.ts` → FAIL ("Cannot find module").
- [ ] **Step 3: Implement** the two pure functions, with the business owner's vocabulary of errors in Portuguese (the message goes straight to the screen: mention the **name** of the step, never the id).
- [ ] **Step 4: Spin and watch** — 7/7.
- [ ] **Step 5: Sabotage each rule** (one at a time, confirming from `grep` that the mutilation entered the file) and check that the corresponding test is red. Only then commit.
- [ ] **Step 6: Commit** — `feat(funil): regras puras do mapeamento passo→etapa`

---

### Task 2: Mapping API

**Files:** Create `app/api/v1/pipelines/[id]/agent-mapping/route.ts` · Test ao lado

**Interfaces:**
- Consumes: `validarMapeamento`/`diffParaUpdates` (Task 1); `requireRole`, `ok`/`fail`, `createClient` de `@/lib/supabase/server`.
- Produces: `GET` → `{ data: { etapas: Array<{id, name, is_won, is_lost}>, mapeamento: Record<passo, stageId|null> } }`; `PUT` receives `{ mapeamento }` and returns the new state.

- [ ] **Step 1: Write the tests that fail** — covering: 403 for role below manager; 404 for pipeline from another org (**the test that matters most**: set up the scenario with the pipeline existing in another organization and confirm that the response is 404 and that no `UPDATE` was issued); 422 for mapping that violates coherence, with the Task 1 message arriving in the response body; 200 on the happy path issuing **only** diff updates.
- [ ] **Step 2: Run and watch fail.**
- [ ] **Step 3: Implement.** Validate **before** touching the database — CHECK is the safety net, not the first line of defense: raw error `23514` becomes an incomprehensible message for the user. Treat `23505` (single index) as 409 with the conflicting step name. Audit `pipeline.agent_mapping_updated`.
- [ ] **Step 4: Rotate and watch it pass.**
- [ ] **Step 5: Prove against the real bench** with a test pipeline: write a map, read it back, and **prove the refusal** by trying `won` in a non-gain step. Delete the test pipeline and confirm the count.
- [ ] **Step 6: Commit** — `feat(funil): API de mapeamento passo do agente → etapa`

---

### Task 3: The screen

**Files:** Create `app/app/settings/tenant/pipelines/_mapping.tsx` e `hooks/pipelines/useAgentMapping.ts` · Modify `app/app/settings/tenant/pipelines/_client.tsx`

- [ ] **Step 1: O hook**, no molde de `hooks/ai/useRouters.ts` (react-query + `apiClient`).

- [ ] **Step 2: The section**, within the pipelines screen that already exists. Form: **one line per step of the service**, in the order in which the customer progresses, each with a selector for the stages of that pipeline plus the option **"Do not move the card"**.

Mandatory text at the top of the section, because it's what makes the screen self-explanatory:

> *"When the agent advances in the service, the customer card can move alone in your pipeline. Choose which stage it goes to at each moment. Leaving it at «do not move» is a valid choice — the card stays where it is and the agent continues working."*

Rules of behavior:
- **Won and lost only offer compatible steps.** Instead of letting the user choose the wrong one and showing an error later, the "customer closed" selector only lists steps marked as won. If there are none, the selector explains: *"No stage in this pipeline is marked as closing — select one in the stage configuration."*
- **Step already used disappears from the other options** (the unique index becomes an absence, not an error).
- Saving is **explicit** (button), not with each change — it is a configuration that the user wants to review in its entirety before applying.

- [ ] **Step 3: Connect the Evolution Panel to this screen.** In `components/ai/EvolutionGaps.tsx`, the pipeline gap CTA today points to `/app/kanban` with the verb **"See"** — because there was nowhere to fix it. It now points to this section with an action verb. **This step is what closes the cycle:** the panel stops just reporting the gap and starts leading to the repair.

- [ ] **Step 4: Typecheck and lint** — 0 in both.

- [ ] **Step 5: Test on the screen, clicking (gate).** Production server (`npm run build` + `next start`), login as manager. Map two steps, save, reload and confirm that it persisted; try to map "customer closed" to a common step and confirm that the screen **does not offer** the option; undo a mapping and confirm that the step appears again in the other options. **Click the CTA on the panel** and confirm that it arrives in this section.

**EVALUATE THE EXPERIENCE, and this is gate:** does a clinic owner understand, on his own, what he is configuring? Does he understand that "not moving" is a choice and not a mistake? Any “no” becomes a correction before reporting.

- [ ] **Step 6: Commit** — `feat(funil): tela de mapeamento do funil do agente`

---

### Task 4: Fechamento

- [ ] **Step 1: Live map** — the new screen enters `docs/architecture/` with at least 2 edges: `painel → tela de mapeamento` (the gap becomes action) and `tela de mapeamento → turno do agente` (the configuration changes the behavior). Run the validator and re-render.
- [ ] **Step 2: Proof that the cycle closes** — with a mapping configured on the screen, exercising the bridge (`tests/sonda-agente-move-card.ts` already has the scenario `pelaPonte()`) and confirming that the card moves to the step **chosen on the screen**. It is proof that user configuration reaches agent behavior.
- [ ] **Step 3: Final check** — `npm run typecheck`, `npm run lint`, `npx vitest run`, `npm run test:db`, each with exit code captured directly.
- [ ] **Step 4: Handoff** atualizado.

---

## Notas

**Why not an onboarding wizard:** Tempting, but the newly installed tenant hasn't named his steps yet — mapping before what to map exists would reverse the natural order. The screen lives where the steps are configured, and the Evolution Panel pulls the user there **when the gap starts to cost** (the agent wanted to move and had nowhere to go). That's the honest trigger.

**Out of scope:** suggest automatic mapping by name similarity ("Proposal" → `negotiating`). It's tempting, and it's exactly the kind of guesswork that `lib/leads/agent-stage-sync.ts`'s header prohibits — moving the card by semantics that the tenant hasn't declared. If one day it comes in, it has to be a **suggestion that the user confirms**, never automatic application.
