# #3436 — prediction written BEFORE any code (STEP 0 + sabotage)

Base: `main` 40db347080, worktree `/root/workspace/wt-3436`, branch `fix/3436-on342`.
This file was written before touching `route.ts` or any test. The predictions
below are NOT rewritten later; If the measurement diverges, the divergence is reported here.

## STEP 0 — what the code says, measured by reading (before running)

The task briefing talks about "leakage between organizations". Reading the code does not
supports this:

- `lib/escalacao/retomada.ts:132-139` — conversation reading filters `id` **and**
  `organization_id` (org comes from `activeOrg.orgId`, never from input).
- `lib/escalacao/retomada.ts:151-156, 168-175` — contact read/written with
  `organization_id` explicit; `:227-241` the UPDATE of the conversation is the same; `:206-213` the PRC
  `fn_conversation_assign` receives `p_organization_id`; `:290-301` or `emit_event` ditto.
- `app/api/v1/conversations/[id]/reactivate-bot/route.ts:43-58` — the route passes
  `organizationId: activeOrg.orgId` and nothing else.

Predicted conclusion: **no cross-org leak on this route** — call with a conversation
from another tenant already falls into `conversation_not_found` → 404, without writing. The real defect of
issue 3436 is intra-org and cross-ATTENDENT: the route does not look
`conversations.assigned_to_user_id` against the session user, then any `agent`
releases the owner of a colleague's conversation.

## Prediction — round 1 (code intact, new tests already written)

| file | case | predicted |
|---|---|---|
| `route.dono.test.ts` | agent in ANOTHER agent's conversation → 403 | **RED** (`expected 200 to be 403`, and `devolverAtendimentoAoAgente` called 1x) |
| `route.dono.test.ts` | agent in conversation without owner → 200 | green |
| `route.dono.test.ts` | agent in OWN conversation → 200 | green |
| `route.dono.test.ts` | manager in colleague's conversation → 200 | green |
| `route.isolamento.test.ts` | tenant B's agent in tenant A's conversation → 404 and A's line intact | **green** (org filter already exists in `retomada.ts:136`) |
| `route.isolamento.test.ts` | CONTROL: tenant A agent in the conversation itself → 200 and `assignee_kind='ai'` | green |
| `route.test.ts` (existing) | cases of #2379 | green (the mock of `createClient` is `{}` and, before the fix, the route does not touch the client) |

Predicted round 1 footer: `Test Files 1 failed | 2 passed (3)`, `Tests 1 failed | N passed`.

## Forecast — sabotage (after repair, everything green)

**S1 (mandatory): delete the conversation reading organization filter** —
remove line `.eq("organization_id", organizationId)` from `retomada.ts:136`.

Previsto:
- `route.isolamento.test.ts` case of tenant B → **RED**: the function finds the conversation from
  tenant A (the stuntman only returns the line when ALL filters match), follows the flow,
  releases the owner of A through the RPC and answers **200** where the test requires 404; the assertions of
  intact line also accuse (`assigned_to_user_id` of A becomes `null`, `assignee_kind`
  becomes `'ai'`).
- `route.dono.test.ts` → green (the function is mocked there; it is the RULE test, not SQL).
- `route.test.ts` → green.

Expected footer of S1: `Test Files 1 failed | 2 passed (3)`, `Tests 1 failed | N-1 passed`.

**S2: delete the route refusal branch** (the new `if (dono && … roleAtLeast …)`) —
predicted `route.dono.test.ts` colleague's case **RED** (200 instead of 403), rest green.
S2 is not the required sabotage; comes as a second proof that the rule test measures the
new code and not chance.

## What these tests DO NOT measure

- There is no Postgres on the bench: the RLS and atomicity of `fn_conversation_assign` are not
  exercised; the stuntman returns line when the filters hit, which proves the **filter**,
  not the policy.
- The window between the owner's reading (in the route) and `release` (in the function) remains open —
  `p_enforce_expected: false` continues as is. This repair does not close it.
- The cron path `handoff-devolucao` (calls sessionless function) is not affected.

## ADDENDUM — written BEFORE round 1, after adding a 4th case

When writing `route.isolamento.test.ts` a case was entered that was not in the table above
(written after it, previewed here before running):

| file | case | predicted |
|---|---|---|
| `route.isolamento.test.ts` | "agent from tenant A in the COLLEAGUE conversation (same org) also does not return" | **RED** without the repair (200 instead of 403), **green** with it |

Reason for existing: proves that isolation by organization (which already works) and refusal
by owner (which is missing) are distinct invariants that coexist on the same real path.
Round 1 footer revised to: `Test Files 2 failed | 1 passed (3)`,
`Tests 2 failed | N passed`.

---

# MEASURED (predictions above have NOT been rewritten)

## STEP 0 — round 1, code intact

`pnpm vitest run` in the three files in the folder → **rc=1**, `Test Files 2 failed | 1 passed (3)`,
`Tests 2 failed | 9 passed (11)`.

- `route.dono.test.ts > agent na conversa de OUTRO atendente` → `AssertionError: expected 200 to be 403`.
  The endpoint returns 200 and returns the command to the agent in the colleague's conversation: **defect confirmed**.
- `route.isolamento.test.ts > tenant B na conversa do tenant A` → **passed (404)**: the filter
  `organization_id` of `retomada.ts` already bars the cross-tenant. **The premise "leak between
  organizations" in the briefing is not confirmed** — the defect in issue 3436 is intra-org, cross-attendant.
- Divergence with the prediction: the 4th case of `route.isolamento` (colleague from the same organization) was also
  red (`200` instead of `403`), as the addendum predicted. Count 2 vs. 2 provided for in the addendum.

## S1 — `.eq("organization_id", …)` removed from reading the conversation (retomada.ts)

→ **rc=1**, `Test Files 1 failed | 2 passed (3)`, `Tests 2 failed | 9 passed (11)`, both cases
cross-tenant of `route.isolamento.test.ts` reds with `expected 409 to be 404`.

**Predicted vs. measured — where did I go wrong:** predicted 1 failure and status **200 with tenant A line
mutated**. Measured: **2 failures** and status **409** (`state_conflict`). Reason: org filter is not
the only one — the UPDATE of the conversation, the RPC `fn_conversation_assign` and `emit_event` also receive
`organization_id`, so the writing doesn't leak; what leaks is the **response code**: tenant B
receives "Someone has taken over this conversation now" (409) for a conversation that, for him, does not exist.
The double reproduces the PRC contract (`id AND organization_id`, no line → empty no error), which
explains the 409 instead of the 200 I predicted. What the prediction got right: the new test turns red
when the org filter exits. What she got wrong: the number of misses and the shape of the miss.

## S2 — route refusal branch neutralized (`if (false && …)`)

→ **rc=1**, `Test Files 2 failed | 1 passed (3)`, `Tests 2 failed | 9 passed (11)`:
`route.dono.test.ts > OUTRO atendente` and `route.isolamento.test.ts > COLEGA (mesma org)`,
both `expected 200 to be 403`. **Predicted = measured.**

## Restoration and final measurement

- `lib/escalacao/retomada.ts` restored by `cp` from backup; `sha256` identical to the original
  (`f6517eaa…8437`) and empty `git diff` for the file.
- `route.ts` restored by `cp`; `sha256` identical (`816c42d7…3f23`).
- Vitest final (6 files: the 3 in the folder + `tests/unit/escalacao-retomada.test.ts` +
  `conversations/bulk` + `conversations/[id]/transfer`): **rc=0**, `Test Files 6 passed (6)`,
  `Tests 60 passed (60)`.
- `NODE_OPTIONS=--max-old-space-size=6200 pnpm typecheck`: **rc=0**.
- `pnpm lint:role-rank`: **rc=0** (`ok (nenhum ROLE_RANK[ fora de lib/auth/ em app/api)`).
