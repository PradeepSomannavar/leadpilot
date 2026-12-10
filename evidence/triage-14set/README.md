# On-screen test of batch 1 of the screening — 14/Sep/2026

The images in this folder are the basis of the statement made in PR **#809**: the changes
batch 1 interface were exercised **on the screen**, with Playwright directing a
real browser against a Supabase **local** (guarding `playwright.config.ts`
refuses URL outside of localhost and has not been worked around).

`curl` and API calls don't count here — they validate the backend, not what the person sees,
click and understand. It is the Doctrine of Visual QA with Real Resources (DoD 12 of `CLAUDE.md`).

## What each image proves

### #716 — the schedule type "Reactivate" button
- `716-reactivated-return-to-be-marcavel.png` — the deactivated type becomes active again, and the
  return is read in **new navigation** (`/app/agenda`), not in local state: what
  survives navigation was recorded. On `main` this button **never** worked — the
  Zod silently dismissed `is_active`.

### #717 — the update screen tells you where you are
- `717-to-request-sent.png` — "Order sent" and the clock, right after the click.
- `717-b-updating.png` — the intermediate state, which was previously silent.
- `717-c-install-finished.png` — the outcome read on a **recharge without a heartbeat in the
  middle**, which is exactly the defect window: before, the screen was silent there.
- `717-d-in-day.png` — "you are on version 1.1.0", the resting state.

### #719 — revoking and returning access paint the line right away
- `719-revoked-reply-before.png` — line changes with POST response
  **pinned** by `page.route`: the painting is truly optimistic, not the refetch coming
  fast.
- `719-rollback-after-rejection.png` — the undo, measured with the refetch **also stuck**.
  What comes back to the screen can only have come from rollback.

### #727 — each screen says its own name on the tab
- `727-title-team.png` — one of seventeen. The others were measured by
  tool (`page.title()` on the 17 routes: 17 titles, specific and distinct,
  none with the landing phrase), because the tab title is read by API, not by eye.

### #740 — the rejected suggestion leaves the screen, and the failure says the reason
- `740-to-suggestion-in-screen.png` — the suggestion offered.
- `740-b-rejected-exited-of-screen.png` — reject clears the panel **and confirmation
  stay**.
- `740-c-failure-with-reason.png` — with the agent unpublished, the screen shows "None
  published agent serves this channel…” (422 `reply_no_agent`), not the generic phrase.

## What these images DO NOT prove

- **#732** (official Meta channel) has no image, and the reason is the code:
  `https://graph.facebook.com` is handwritten in
  `lib/channels/meta/validate-credentials.ts` and in
  `lib/channels/adapters/meta-cloud.ts`. Only the **version** of the API is a knob; the host is not.
There is no way to put a local receiver in place of the Graph, and connect the number via the screen
would require real WABA and token. Coverage of this channel is unity — backend, not
screen. It is recorded as a named debt.
- The refusal exercised in #719 was **fabricated** (500 via `page.route`): does not exist
screen path that makes `reactivate` actually refuse.

## How to redo

The specs that produce these images are at `tests/e2e/qa-screens-titles.spec.ts`,
`tests/e2e/qa-team-colors-in-time.spec.ts` and
`tests/e2e/qa-suggestion-rejected-and-reason.spec.ts`, and all three are registered in
`SPECS_PARTE_3` from `.github/workflows/e2e.yml` — image without spec that regenerates it
screenshot, not evidence.
