# Handoff — `filtro-por-marcador-pela-tela` case 131 only turns red in PR #963

> Doc LIVE. Every session that resumes this reads from here first. Written on 2026-09-19,
> when the terminal that coordinated the investigation died (`app_reopened`) with the
> result already measured and not delivered.

## The defect, in one line

`tests/e2e/filtro-por-marcador-pela-tela.spec.ts:131` (Inbox #1206) exceeds 300 s in
click of bookmark option. **The spec has not changed**: it passes through the base and main, and only
failed PR #963 (`saraivabr:saraiva/social-native`).

## What is MEASURED (with the ruler attached)

Only **case 131** compares between the three SHAs — the total of part 5 changes per SHA (50 / 53 /
52+1) and is not a ruler.

| SHA | run/job | case 131 |
|---|---|---|
| base `92390306e` | 35452412529 / job 105921757650 | ✓ **11.1 s** |
| main `2b58c47a9` | 35462322078 / job 105948275435 | ✓ **8.1 s** |
| PR `63361d78c` | 35465018832 / job 105955670039 | ✘ **300 s** (1 failed / 52 passed) |

Green **with clock** in the first two — not a skip.

And the spec and helper are identical in all three:

```bash
git diff 92390306e 63361d78c -- tests/e2e/filtro-por-marcador-pela-tela.spec.ts tests/e2e/qa-l12-comum.ts   # vazio
```

**Conclusion this supports:** the cause is what the branch ADDS. It's not infra, it's not the
test, is not the basis.

## A cronologia exata (trace do run vermelho)

Trace anchor: `wallTime 1789847185632 ↔ monotonicTime 114891.375`.

| mono | what happened |
|---|---|
| 122159-122161 | `/contacts`, `/conversations?limit=50`, `/contact-tags` → tag PATCH invalidation, **honey** |
| 122164 | click that OPENS the selector |
| 122297 | starts waiting for the `vip-…` option |
| **122506** | `locator resolved to <div role="option" …>` — appeared **209 ms late** |
| 122510-122514 | `captura()` = `page.screenshot({ fullPage: true })` |
| **122591** | click starts → `waiting for …` and **never resolves**, 300 s |

The call log has **only one line**. Playwright didn't try to click: it's not an element
covered, not unstable, not outside the viewport — it is a **missing element from the tree**. A
screenshot of the failure confirms the final state: selector **closed** ("All tags"), without
overlay. Inside the case it is ~7 s so far, against 8.1 s in the main: **machine load is not
explains**.

### The data that narrows the search the most

**Zero API calls between mono 122200 and 123200** — the window where the option leaves the DOM.
157 calls in the entire case, **none** with status >= 400. Therefore:

1. nothing came from the server to exchange the data at that moment;
2. `<Providers>`'s tree **didn't** reassemble (reassembly would redo the queries, and there is no network);
3. what closed the menu is **purely the customer's effect**.

And between the locator resolve and the click, **only one thing** runs: the screenshot `fullPage`, which
resizes the viewport to **document height**.

## Candidates, and the status of each one

| candidate | verdict | artifact |
|---|---|---|
| `InboxFilters` 30 s refetch | **dead** | experiment on run 35465018832 failed the same; and `InboxFilters.tsx` does not change in the branch |
| `FloatingInbox.tsx` (+359, new) | **inactive in this case** | `components/inbox/FloatingInbox.tsx:40` → `if (rota?.startsWith("/app/inbox")) return null;` |
| `ChannelLogo.tsx` (+27, new) | **dead** | `<span>` with icon; zero network, zero effect |
| embed `social_platform:metadata->>…` em `_handler.ts:95` | **fraco** | coluna existe (`baseline.sql` → `"metadata" "jsonb" NOT NULL`); `/api/v1/conversations` respondeu **200 seis vezes** no run vermelho |
| `draft-reply` loop (72 calls, 1 every ~4.1 s, does not stop) | **not from the branch** | `ReplyReviewPanel.tsx` has `refetchInterval: 4000` and **does not change** in diff |
| `activeOrg` blinking → `AuthProvider.tsx:89` reassembles everything | **weakened** | reassembly would require mesh on the window, and there is none |
| **`LeadEnrichment` (+131, new) makes the page taller → `fullPage` resize is bigger** | **alive, unmeasured** | visible in the screenshot as "About the company"; is the only one that explains base-green/PR-red with identical spec |

## The next step (instrumentation, already written)

Commit experiment to branch, **to revert later**. Measures the mechanism, not a bit:

- `MutationObserver` on `documentElement` records each input/output of `[role=listbox]` and
`[role=option]` with `performance.now()`, count, **`scrollHeight` and `innerHeight`**,
plus `resize` and `focusin`. Observer **instead of** sampling every 100 ms: the window is
  85 ms e a amostra erraria.
- `olha()` **before and after** from `captura()` — that's what separates "the screenshot is the trigger"
of "the option had already left before him".
- `page.on('console' | 'response' >= 400 | 'requestfailed')`.
- click `timeout: 15_000` instead of 300 s: saves ~285 s of CI, and the value is
in the film.

## Instrument traps paid in this investigation

1. **`frame-snapshot` of the trace is INCREMENTAL.** Presence is data; **absence is not**. One
of them marks the menu as closed at a time when it was proven to be open.
An entire table of "the list swings 2→1→0" was assembled from this and discarded.
2. **The trace stored `content.text` with 0 bytes** in all responses — you can't
affirm what came back in the body, just the status.
3. **Green run does not go up artifact**, so there is no green trace to compare.
4. **Blind probe gives plausible zero**: `awk '/CREATE TABLE (public\.)?channel_sessions/'` gives
   zero porque o baseline escreve `CREATE TABLE IF NOT EXISTS "public"."channel_sessions"`.
The positive control (counting the lines that `awk` returns) charged before the zero turned
affirmation.

## Hygiene of this branch

`cb/963` is a local copy of `refs/pull/963/head` — from a **fork**. The push goes to
`https://github.com/saraivabr/DeskcommCRM.git HEAD:saraiva/social-native`, never stops
`origin` (there he creates a new branch and the work does not reach the PR). An experiment
previous has already been reverted (`eb86b07d0`); `InboxFilters.tsx` matches byte by byte with the base.
