# `rolling_summary` Ceiling: postponed, with trigger

**Status:** no code. No knobs exist. This file records the trigger and drawing for the
decision not to become a dead letter. Front F of the token study of 10/31/2026.

## Why not now

O resumo acumulado (`lead_checkpoints.rolling_summary`) se estabiliza sozinho: o maior medido
it was 1,831 characters long, and the p95 of the last contact checkpoint was 1,179. Not a roof today
cuts nothing and would cost an extra model call per shift for nothing. The knob
`ROLLING_SUMMARY_MAX_TOKENS` is only born in the same PR as the implementation, because a knob without a consumer is
event without a consumer (anti-pattern 3).

## Gatilho

Implement when the p95 of the last checkpoint per contact exceeds **2,500 characters**. THE
measurement, read-only, runs on installation and it does not depend on whoever reads this file to remember the number:

By `seq`, not by `created_at`: `created_at` can draw, and `seq` is the order the agent uses
to read the last checkpoint (`latestCheckpoint`, `lib/agent-engine/agent/inbound-turn.ts`).

```sql
with u as (
  select distinct on (organization_id, contact_id) length(rolling_summary) l
  from lead_checkpoints
  order by organization_id, contact_id, seq desc
)
select percentile_cont(0.95) within group (order by l) from u;
```

## Design (when the trigger fires)

- An extra order for the cheap model, **only** when the summary goes beyond the ceiling, at the close of the
  turno (`fecharOTurno`, `lib/agent-engine/agent/abertura/checkpoint.ts`).
- The condensed version is only accepted if parsed, made smaller and **preserves all tokens with digits**
(date, value, telephone, order number). Either one fails, the original remains.
- `commitments`, `objections`, `next_action` and `declaracao` are never exchanged: only the
  `rolling_summary`.
- Turn closing test: summary above the ceiling comes out smaller with the digits intact; summary
condensate that misses a digit is rejected and the original remains.
- The `ROLLING_SUMMARY_MAX_TOKENS` knob is turned OFF, and when closed, closing is byte by byte.
today.
