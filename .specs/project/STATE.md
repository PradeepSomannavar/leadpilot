# State

**Updated:** 2026-08-22

## Preferences

- Spec-driven TLC: Specify → Design → Tasks before Execute for this feature.

## Decisions

- CRM automation ≠ follow-up: event clock vs `next_eval_at`. The visual canvas can borrow from Sage/React Flow; the schemas and engines stay separate.
- P1 = compile to v1 columns (no migration). P2 = `graph jsonb` + branching traversal.
- Rule→rule chaining (depth >1) remains out of scope (v1 2026-07-17).

## Blockers

- None. Spec/design/tasks stay in Draft until the user approves them.

## Todos

- Approve the spec (P2 in the MVP or just the 1:1 canvas).
- Execute only after approval.

## Deferred

- Round-robin assign_owner, new triggers, wait/AI in automation, hosted form.
