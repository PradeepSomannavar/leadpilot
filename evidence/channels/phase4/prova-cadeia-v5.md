# The chain `before_send` becomes v5 — and only the trace changes

Phase 4, Task 3. Measured against the local bank with a REAL AI turn
(`scripts/provoke-agent-turn.ts`), worker fresco.

## The diff that is the proof

```
$ diff evidence/channels/baseline/gates.csv evidence/channels/phase4/gates.csv
4a5
> messaging_window,skipped,not_applicable
```

**One line added. Zero lines changed.** The original eight gates maintain
verdict and order; the new gate enters between `pacing` and `spinning` and registers
`skipped` because the shift channel is self-restricted (WAHA speaks freely at any
time — there is no window).

The string in production, read from `before_send_traces`:

```
stop              -> pass
lgpd              -> pass
pacing            -> pass
messaging_window  -> skipped (not_applicable)
spinning          -> pass
promise           -> pass
semantic_promise  -> pass
case_promise      -> pass
disclosure        -> pass
```

## Why was the v4 baseline NOT overwritten

`evidence/channels/baseline/gates.csv` proved what it needed to prove: that Phases 0–2
They didn't change any behavior. Overwriting it would erase that evidence.

The reference from now on is this file (`evidence/channels/phase4/gates.csv`,
9 lines). The `diff` above is the bridge between the two, and why the difference is
legitimate is written here — rather than someone in the future finding the diff dirty and
"consertar".

**This is a trace change, not a behavior change.** No message changes destination:
the gate only arms on a channel that requires a template outside the window, and no session of the
environment is of this type.

## Finding the way: the local bank was after the code

The first provoked turn died with `column v.manifest does not exist`, after
5 attempts. It wasn't the gate: the merge with `main` (79 commits) brought the migrations
`0068_skills_marketplace`, `0069_seed_platform_skills`, `0085_intent_router` e
`0086_knowledge_searches`, and the local bank — applied from `baseline.sql`
BEFORE the merge — I didn't have them. Applied, the shift passed.

Measurement lesson: new code with old bank fails for reason that **seems** to be from the
new code. It's worth checking the schema before announcing the change.
