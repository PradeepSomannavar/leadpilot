# Measured sabotage — waves 1 and 2 of the epic "living cases"

Ruler: worktree `DeskcommCRM-casos-vivos`, branch `feat/casos-vivos`, HEAD `3ffeb8487`.
Each round undoes ONE protection, rotates the target invariant with `pnpm test:db <arquivo>` and restores
the sabotaged file — with `md5` checked before and after, and a guard that **aborts the round if the
diff has not reached the file** (the first attempt did not reach it, and two "green" ones that did not
proved nothing were discarded by this guard).

## Wave 1 — `caso-so-nasce-do-motor.test.ts` (29 cases)

| round | what was undone | predicted | measured |
|---|---|---|---|
| S1 | `grant insert on agent_cases to authenticated` back | 2 red | **5** — the 2 expected, plus 3 from the chain with 0274: with the table writable again, `fn_aplicar_travas_de_suporte()` **replants** the `support_write_*` policies, and the cases that require "zero write policies" fail |
| S2 | `ai.case_opened` outside `emit_event` reserve | 1 red | **2** — case (d) and the new case "the TWO guards add up" (written after the prediction) |
| S3 | `revoke` of `conversation_assignment_events` removed, policy kept taken down | 2 red | **4**, all from the sabotaged table (the same thread as 0274) |

The divergence between predicted and measured is **on the safe side**: in no round did anything turn green
which should be red. What the prediction did not contain was the reaction of the locking function of the
migration 0274 — which is correct behavior and is now written.

## Wave 2 — `lgpd-caso-anonimiza.test.ts` + `cascata-lgpd-nao-encolhe.test.ts` (21 cases)

| round | what was undone | predicted | measured |
|---|---|---|---|
| S1′ | the `agent_cases` step in the cascade stops erasing (columns swapped with themselves) | 4 red (with step REMOVED) | **4**: title, summary/lock, context, and "running again is no-op". The `counts` case turns green because the step continues counting lines — it's the difference between removing the step and emptying its effect, and it's why they both exist |
| S7 | **sabotage the FIX**: remove `agent_cases` from the turnstile's NAMED list, with the function intact | 1 red | **1** — "RATCHET: no table entered the cascade without being declared here." The comparison goes both ways, so loosening the list does not go silently |

## What these rounds DO NOT prove

- I didn't run S2–S6 or S8–S9 of wave 2 (their prediction is in the wave report).
- No screen proof: this is wave 12, with browser driving the product.
