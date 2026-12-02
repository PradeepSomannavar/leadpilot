# Phases — gov-loop (Service Governance)

> Loop for building the DeskcommCRM service governance epic.
> Ported gale-loop machine; doctrine of sovereign DOMINION is the `CLAUDE.md`
> of this repo (+ `docs/specs/`). This plan only governs PROCESS (maker≠checker,
> features, gates). Non-negotiable order: **tests before behavior** —
> the invariant suite (G1) is the eval of this epic.
>
> Backlog origin: 7 axes of pain extracted from real feedback from users
> model system (TomikCRM), abstracted by theme (zero PII): (1) RBAC
> broken/dangerous, (2) assignment as 1st class field, (3) transfer/take over,
> (4) routing+queue+schedule, (5) view scope, (6) AI→human handoff,
> (7) tags/source. Declared anti-pattern (model system lesson): UI before
> data model, and enforcement behind feature-flag default-off.

## Branch and merge

- Phases run `gov/G<N>` from `main`. Never use namespace `vendaval/*`
  nor `feat/EPIC-*`.
- Phase turn = human act (checkpoint `.approved` + merge with
  `DESKCOMM_GOV_PHASE_MERGE=1`, or PR — owner's choice at checkpoint).
- Continuous attention: the chain `vendaval/F2-*` may have unmerged migrations.
  The migration gate validates the sequence `NNNN` against ALL local branches.

## G1 — Evidence & foundation (eval-first)

No change in product behavior. Exits the phase when:
- Consolidated green CI exists (local + GitHub Actions) and runs typecheck+lint+test:unit.
- Postgres disposable validates `baseline.sql` in install and update modes.
- Suite of governance invariants exists, covers the 7 axes, green with
  `test.fails` explicit in the gaps (the ratchet: corrected gap forces the test to flip).
- Audit spec-04/05 vs real registered code (done/not-done table with file:line).
- Target data model detailed in spec 13 (draft DDL + role×resource matrix).
- Owner product decisions collected (G1-06 — human_input).

## G2 — real RBAC

Axis 1 (the "atendente=owner" bug of the model system never arises here). Leaves when:
- Role×endpoint matrix applied server-side in `/api/v1` (not just RLS, not just UI).
- Member role is editable post-invitation, with audit.
- RBAC invariants of G1 all green (flip of `test.fails`).
- E2E of roles passes (agent does not access settings/billing/tokens; viewer read-only).

## G3 — Assignment & transfer

Axes 2, 3 and 7. Exits when:
- Every change of conversation owner (claim/transfer/handoff) generates an auditable event.
- IA is a 1st class assignee (`assignee_kind`) — handoff = audited reassignment.
- Kanban/lista shows lead owner; filter by owner; mass assignment.
- Conversation tags exist with filters.

## G4 — Viewing scope

Axis 5 ("Select without where" never again). Leaves when:
- `visibility_mode` by org applied in RLS (conversations/messages are no longer flat
to roll `agent`), with 2-tenants + 2-attendants test.
- Inbox/Kanban respect scope; manager+ sees everything.
- Metrics with filter by person responsible + individual performance.

## G5 — Router, queue & panel

Axis 4 — what the model system never had. Leaves when:
- Routing configuration per org (mode, capacity) + availability/schedule per attendant.
- Distribution Worker via `event_log` (trigger never does HTTP — repo doctrine).
- Visible queue with position; operative attendant management admin panel.

## G6 — Contract for external agents

Axis 6 — the surface that Vendaval consumes. Leaves when:
- MCP governance tools (assign/tags/queue) + `crm_request_human_handoff`
aware of queue/time.
- `ai_dispatch_mode` in `organizations.settings` respected by the dispatcher.
- Reading tools expose assignee/tags/stage/queue.
- `docs/specs/14-contrato-governanca-agentes-externos.md` published with refs
`arquivo:linha` checked. **The `.approved` of this phase is the trigger for the FG phase
of Vendaval.**
