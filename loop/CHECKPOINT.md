# CHECKPOINT.md — phase checkpoint protocol (gov-loop)

The loop runs autonomously WITHIN a phase; the phase change is a human decision.
The checkpoint is the only point where the human enters the happy path — and that is why the
The report has to give the owner everything he needs to make a decision in 10 minutes.

## When the report is issued

By the loop session itself (LOOP.md §5), when:
- **Complete phase**: all phase features with `passes:true`; or
- **Phase locked**: no eligible features — they are only frozen in the inbox or
`human_input` pending → report marked `INCOMPLETO — bloqueado` in the title.

Arquivo: `loop/checkpoints/<FASE>-report.md` (e.g. `G1-report.md`), committed to
phase branch (`gov/G1`).

## What the report contains (template required)

```markdown
# Checkpoint <FASE> — <nome da fase> — <data>
Status: COMPLETO | INCOMPLETO — bloqueado

## 1. Entregue nesta fase
| Feature | Título | Commit | Verificação |
|---|---|---|---|
| G1-01 | gate de CI consolidado | abc1234 | gov-verifier PASS 2026-07-20 |

## 2. Evidências (prova, não afirmação)
Por feature de peso: o comando/cenário rodado e a saída observada, colável.
Feature com superfície de UI: screenshots em loop/checkpoints/evidence/<FASE>/
referenciados aqui.
+ Gate específico da fase (ver tabela abaixo) com número/evidência.

## 3. Pendências
Itens abertos da inbox COPIADOS aqui (id, feature, o que precisa do humano) +
features adiadas. (A inbox é operacional e fora do git — a cópia no relatório é o
registro auditável.)

## 4. Riscos observados na construção
O que o loop viu que a spec 13 não previa (dívida assumida, gap novo, acceptance
frouxo). Máx 5 bullets, sem drama.

## 5. O que a PRÓXIMA fase precisa
Pré-requisitos: inputs humanos, decisões pendentes, infra.
(Ex.: G1→G2 precisa das decisões de produto do G1-06 respondidas.)

## 6. Custo da fase
Nº de sessões (sessions.log, linhas started da fase), duração, estimativa de
tokens se disponível.
```

### Specific gates per phase (from `plan/phases.md` — the report MUST highlight them)

| Phase | The report is only approvable if it proves... |
|---|---|
| G1 | Consolidated green CI (local + GitHub Actions) running typecheck+lint+test:unit; Postgres disposable validates `baseline.sql` in install and update modes; suite of invariants covers the 7 axes, green with `test.fails` explicit in the gaps; spec-04/05 audit vs real registered code (done/not done table with file:line); target data model detailed in spec 13 (draft DDL + role×resource matrix); owner product decisions collected (G1-06). |
| G2 | Role×endpoint matrix applied server-side in `/api/v1` (not just RLS, not just UI); post-invitation editable member role, with audit; G1 RBAC invariants all green (flip of the `test.fails`); E2E of roles passes (agent does not access settings/billing/tokens; viewer read-only). |
| G3 | Every change of conversation owner (claim/transfer/handoff) generates an auditable event; IA is a 1st class assignee (`assignee_kind`) — handoff = audited reassignment; Kanban/list shows lead owner, filter by owner, mass assignment; conversation tags with filter. |
| G4 | `visibility_mode` per org applied in RLS (conversations/messages are no longer flat to role `agent`), with 2-tenants + 2-attendants test; Inbox/Kanban respects scope, manager+ sees everything; metrics with filter by person responsible + individual performance. |
| G5 | Routing configuration per org (mode, capacity) + availability/schedule per attendant; distribution worker via `event_log` (trigger never does HTTP); visible queue with position; operative attendant management admin panel. |
| G6 | MCP governance tools (assign/tags/queue) + `crm_request_human_handoff` aware of queue/schedule; `ai_dispatch_mode` respected by dispatcher; reading tools expose assignee/tags/stage/queue; spec 14 published with refs `arquivo:linha` checked. **The `.approved` of this phase is the trigger for the FG phase of Vendaval.** |

## How the owner approves (or not)

The owner reads the report and chooses ONE of the three:

1. **Approve**: create the approval file and commit it —
   ```bash
   echo "approved $(date -Iseconds) by Rafael — <observação opcional>" > loop/checkpoints/<FASE>.approved
   git add loop/checkpoints/<FASE>.approved && git commit -m "chore(<FASE>): checkpoint aprovado"
   ```
The file `.approved` is the physical gate in TWO directions: it unlocks the next phase
   (G<n> eligibility requires G<n-1>.approved — LOOP.md §1.6) and sets up the ritual
   turning point (below). (File instead of interactive command because it works
   identical in headless, is auditable in git and does not depend on any tool.)
2. **Approve with reservations**: same file + write reservations as answers
   in the inbox and/or adjust features for the next phase (commit with `DESKCOMM_GOV_PLAN_EDIT=1`).
3. **Decline**: DO NOT create `.approved`. Instead:
   ```bash
   echo "rejected $(date -Iseconds) by Rafael — <motivo em 1 linha>" > loop/checkpoints/<FASE>.rejected
   git mv loop/checkpoints/<FASE>-report.md loop/checkpoints/<FASE>-report.rejected-$(date +%F).md
   git add loop/checkpoints/<FASE>.rejected && git commit -m "chore(<FASE>): checkpoint recusado"
   ```
and write what is missing as items/answers in the inbox (pointing out WHICH features
   reopen). **As long as `.rejected` exists, LOOP.md's entry guard
   blocks the phase** — renaming the report does not disable the gate, because the real gate is the
   pair `.approved`/`.rejected` + eligibility by G<n-1>.approved. Unlock =
   reopen `passes:false` in the highlighted features (via `node loop/update-feature.ts`)
   + remove the `.rejected` — act of the HUMAN (or of a session executing the response
   `answered` from inbox, LOOP.md §0.2), with the commit made under
   `DESKCOMM_GOV_PLAN_EDIT=1`. The loop never reopens or removes the `.rejected` for
   own account. The renamed report (`<FASE>-report.rejected-<data>.md`) preserves
   the story; the loop will reissue the report when the phase closes again.

## Phase turning ritual (first post-approval session)

**Detection — deterministic, by git, never by memory** (LOOP.md §1.5): the turning point
is pending when `loop/checkpoints/<FASE>.approved` exists AND
`git merge-base --is-ancestor gov/<FASE> main` FAILURE (the phase branch has not yet
is in main).

The session that detects executes, BEFORE choosing feature — **with the choice of
publication that the owner registered at `.approved`** (the two options below are
valid; the choice belongs to the owner, noted in the observation of the file `.approved` or in the
inbox — when in doubt, option B, which does not publish anything alone):

**Option A — merge + direct push:**
```bash
git checkout main
git merge --no-ff gov/<FASE>
DESKCOMM_GOV_PHASE_MERGE=1 git push origin main   # o ÚNICO push que o pre-push aceita
git branch gov/<FASE+1> main
```

**Option B — Pull Request (the push is from the phase branch; the merge is human at GitHub):**
```bash
DESKCOMM_GOV_PHASE_MERGE=1 git push origin gov/<FASE>
gh pr create --base main --head gov/<FASE> \
  --title "checkpoint(<FASE>): fase aprovada" \
  --body "Report: loop/checkpoints/<FASE>-report.md — aprovado em loop/checkpoints/<FASE>.approved"
# após o merge do PR: git checkout main && git pull && git branch gov/<FASE+1> main
```

Depois: record the turn in progress.md (2 lines) and follow the normal LOOP.md in
new phase.

Racional: post-approval merge/push turns `.approved` into a real gate
publication, not just progress — and the `pre-push` hook (which only accepts push with
`DESKCOMM_GOV_PHASE_MERGE=1`, exported only here) makes this physical, not instruction.
