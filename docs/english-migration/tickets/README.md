# Historical ticket prompts

> For active work use [PLAN.md](../PLAN.md). The prompts and scheduling below are archived.

## Before starting
1. Pull the latest `feat/english-code`. Every agent branches from it.
2. Each agent works on `en/<TICKET-ID>` and opens a PR into `feat/english-code`.
3. Merge PRs as they come in.
   - W1 and W2 PRs touch disjoint files, so merge order doesn't matter.
   - Then tick the ticket in [`../TRACKER.md`](../TRACKER.md).

## Copy-paste prompts
Replace the ID.

**W1 code (W1-C01 … W1-C24):**
```
Do ticket W1-C07 of the LeadPilot English migration.
Read docs/english-migration/AGENT-BRIEF.md, then docs/english-migration/tickets/W1-C.md.
Your scope file is docs/english-migration/tickets/scope/W1-C07.txt — edit only those files.
Branch en/W1-C07 from feat/english-code; open a PR into feat/english-code using the brief's PR template.
```

**W1 docs (W1-D01 … W1-D20):**
```
Do ticket W1-D05 of the LeadPilot English migration.
Read docs/english-migration/AGENT-BRIEF.md, then docs/english-migration/tickets/W1-D.md.
Your scope file is docs/english-migration/tickets/scope/W1-D05.txt — edit only those files.
Branch en/W1-D05 from feat/english-code; open a PR into feat/english-code using the brief's PR template.
```

**W1-SH / W1-SQL:**
```
Do ticket W1-SH of the LeadPilot English migration.
Read docs/english-migration/AGENT-BRIEF.md, then docs/english-migration/tickets/W1-SH-SQL.md (section W1-SH).
Your scope file is docs/english-migration/tickets/scope/W1-SH.txt — edit only those files.
Branch en/W1-SH from feat/english-code; open a PR into feat/english-code.
```

**W2 maps (W2-EXP-01…09, W2-PATHS, W2-ROUTES, W2-DB-01…05, W2-CONTRACTS):**
```
Do ticket W2-EXP-03 of the LeadPilot English migration.
Read docs/english-migration/AGENT-BRIEF.md, then docs/english-migration/tickets/W2-maps.md (your ticket's section).
Only add JSON files under docs/english-migration/maps/ — do not edit code.
Branch en/W2-EXP-03 from feat/english-code; open a PR into feat/english-code.
```

**G1, W3-xx (one at a time, in TRACKER order), W4-xx, W5-xx:**
```
Do ticket W3-02 of the LeadPilot English migration.
Read docs/english-migration/AGENT-BRIEF.md, then docs/english-migration/tickets/W3-apply.md (section W3-02).
Branch en/W3-02 from the latest feat/english-code; open a PR into feat/english-code.
```
(W4/W5 tickets: use `tickets/W4-W5-finish.md`.)

## How many at once
- **W1 + W2:** up to 64 agents in parallel (46 W1 + 18 W2).
  - Each W1-C ticket is about 110–500 files and up to ~450k weighted characters (comments + local identifiers).
  - Expect several hours per ticket.
- **W3:** one at a time. The exception is W3-04a…h (8 in parallel).
- **W4:** about 6 fixed tickets plus about 25 string tickets in parallel.
- **W5:** as many as W5-00 creates.

## If two PRs conflict
- **W1 and W2 never should.** A conflict means a ticket edited outside its scope. Reject that PR's out-of-scope part.
- **For W3 and later,** rebase the later PR on the latest `feat/english-code` and re-run its checks.

## When everything is merged
Tell Claude. W6 (final review, full gates, browser QA, regression fixes, merge to `main`, tag `v1.0.0`) is Claude's.
