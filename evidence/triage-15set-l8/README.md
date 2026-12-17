# On-screen test of batch 8 of the sorting — 15/Sep/2026

The images in this folder are the basis for the visual QA of the integration
`integracao/triagem-15set-l8`, tested on SHA **`33ece762a`** (clean worktree,
`git status` empty before first write).

**Environment, as close as possible to a newly installed VPS:**

- Supabase location at **Postgres 17**, own design (`qa-l8`, ports 5732x), with the
  bench assembled **only by `supabase/baseline.sql`** (`ON_ERROR_STOP=1`), without the
  migrations — what `install.sh` applies.
- Owner created by `scripts/bootstrap-owner.ts` (platform admin, two-way verification
  steps not required) and onboarding completed **through the screen**, skipping the optional.
- `next build` (exit 0) + `next start`, with `.env.e2e`. **Without any `META_*`,
  no `RESEND_API_KEY`, no AI key, no Google.**
- Playwright driving real Chromium against `http://localhost:3021`. The
  scripts refused to run if Supabase was not `127.0.0.1:57321`.
- Measurements per tool (`getBoundingClientRect`, `scrollWidth`, `getComputedStyle`),
  I never look at her.

**A `install.sh` step that the test environment did not have, and was reproduced:**
the installer seeds the cipher key at `private.app_secrets`
(`ensure_encryption_key`, `hostgator-setup-kit/_common.sh`). The e2e prelude does not
do this. Without it, saving the Meta key is refused — with reason, and without recording
nothing (`861-extra-without-key-of-cipher-rejection-with-reason.png`). The key was sown
in the same way that the installer sows, and only then did the journey continue.

## #861 — `/admin/meta`, the installation's Meta App

- `861-01-picker-manage-organizations.png` — the path starts at the path selector
  organization, under "Manage organizations". No URL entered.
- `861-02-menu-admin-api-official.png` — the administration menu has "Official API (Meta)".
- `861-03-screen-never-configured.png` — "Never configured here.", the card
  token says "Doesn't exist yet…", **there is** no generate token button (count 0) and
  "Save" is disabled, empty and with 15 characters; with 16, it enables (measured).
- `861-04-token-generated-copy-now.png` — 32-character key saved: "Your token
  check" + "Copy" + "Copy now."; the key field empties
  (value `""`), the placeholder becomes "(already registered)", the status says "Generated on …".
  Copy puts exactly the screen token on the clipboard (read back).
- `861-05-connections-in-other-tab.png` — "Open Connections in another tab" opens
  `/app/connections?aba=oficial` in a new tab (2 tabs in context).
- `861-06-token-continues-in-tab-original.png` — back to original tab, same token
  continues on the screen.
- `861-07-recarregado-token-some.png` — after reloading, the token is not even
  on the screen nor in the served HTML; is "Generated on …" and "Generate new token".
- `861-08-new-confirmation-token.png` — confirmation says effect: current token
  It stops being valid immediately, the messages continue to arrive. **Cancel does not generate**: o
  `verify_token_created_at` from the bank was identical.
- `861-09-new-token-different.png` — confirm shows a token **different** from the first.
- `861-10-400px-dark-repouso.png`, `861-11-400px-dark-confirmation.png` and
`861-12-400px-dark-token-generated.png` — 400px, dark theme: `scrollWidth` 400 =
  `clientWidth` 400 in all three states, no elements outside the viewport. Of course, the
  400px, also measures 400/400. Measured caveat: 43 character token does not fit
  integer in the field (internal scroll 342px at 201px) — "Copy" takes the entire value.
- `861-13-400px-dark-connections-token-in-installation.png` — Connections › Official API,
  with an existing official channel: "Already registered with the installation administration",
  no "set on server", the token does not appear, and the link to the administration
  exists for the owner and leads to `/admin/meta`.
- `861-14-admin-of-tenant-not-opens-admin-meta.png` — organization admin that does not
  is platform admin: `/admin/meta` ends in `/admin/forbidden` ("Access denied"),
  the form doesn't render, and its selector doesn't offer "Manage Organizations."
- `861-15-admin-of-tenant-connections-without-link.png` — the same admin in Connections: o
  warning appears, link to administration **no** (count 0).
- `861-extra-without-key-of-cipher-rejection-with-reason.png` — see the environment paragraph.

**Handshake from Meta (diagnosis by `curl`, not screen test):** the official channel
does not connect without real Meta (the credential is validated in the Graph API before writing),
then session `meta_cloud` was **inserted by SQL**, with `webhook_path_token` generated
by the bank. Against it: screen token after rotation → `200` with body `x`;
token before rotation → `403`; non-existent path → `404`. Repeated **99 ms
after a rotation** (within 30 s of the resolver memo): new `200`,
previous `403`.

## #860 — Confirm in the "Awaiting confirmation" tab

There is no screen to call "requires approval" on a schedule type. The field was
connected by `PATCH /api/v1/agenda/tipos` **with the owner's session**, on the same route as
the type screen uses (200). Journey, type and orders were created by the screen.

- `860-01-marking-request-in-type-with-approval.png` — the order marked by the grid,
  in the type that requires approval; `pending` is born in the bank.
- `860-02-tab-waiting-with-confirm.png` — two requests in the tab, each line with
  Confirm · Reschedule · Cancel, in that order.
- `860-03-row-exited-of-tab-waiting.png` — Confirm in the tab: the counter goes from
  2 to 1 and the line disappears from the tab.
- `860-04-confirmed-appears-in-next.png` — the same line in "Next"; in
  bank, `confirmed`.
- `860-05-dashboard-of-confirmed-says-scheduled.png` — the appointment panel
  confirmed says "Scheduled" and does not offer "Confirm time".
- `860-06-dashboard-of-pending-with-confirm-time.png` — the other request, still
  pending, there is "Confirm time" on the panel.
- `860-07-dashboard-confirmed-becomes-scheduled.png` — confirm via the panel becomes
  "Scheduled"; end counters: 0 waiting, 2 next.

## #858 — fit outside the grid by the person

Type "1 hour slot" (60 min), journey 08:00–20:00.

- `858-01-grade-of-time-full-1030-not-clickable.png` — in the grid, the 10:30 block
  is disabled, with the reason "outside the times you published"; the one of
  11:00 is free.
- `858-02-dashboard-offers-only-time-full.png` — the "New Schedule" panel only lists
  full hours and there is no free hour field (count 0). **There is no path
  screen to mark 10:30.**
- `858-03-waitlist-offer-1030-marked-through-route-appears-in-grade.png` — the same session
  person, calling `POST /api/v1/agenda/agendamentos` directly (diagnosis,
  not screen): 10:30 → `201`; 20:30, after hours → `201`; 09:30, above the
  9am appointment → `422`. Snaps appear in the grid. (The card from September 18
  10:30 came from an attempt to reproduce the "Internal Error" warning described
  below.)
- `858-04-rejection-by-top-of-appointment-message.png` — **the refusal on the screen**:
  two tabs from the same person choose 17:00; the second mark; the first confirms and
  receives `422` with the warning "This time is already busy in the attendant's schedule —
  by another appointment or by Google Agenda." The panel does not say "Marked."

Event from Google Agenda occupying time: **NOT MEASURED** (no real Google).

**Batch defect, reported and not fixed:** the fragment
`.changes/pessoa-marca-fora-da-grade.md` promises that "one person on the team scores on
any free time" and that before "this wasn't even possible through the screen". The rule
exists on the server, but **no screen reaches it**: the grid only enables blocks with
published time (`GradeDaAgenda.tsx`, `CamadaDeMarcacao`), dragging only accepts
published schedule, and the dashboard only lists route times. Integration Token
does not count as a person (`podeMarcarForaDaGrade`). In practice, the capacity is only
uses calling the API with the session cookie. Give the door (an "other time" in the
panel) is not a small repair; the other way out is the fragment does not promise screen.

## #859 — repeated telephone contact

- `859-01-first-created-contact.png` — the first contact with `+5511976543210`
  (201).
- `859-02-phone-repeated-says-the-reason.png` — the same phone number: `409
  contact_exists`, and the warning says "There is already a contact with this phone number." (the ID
  of the warning is the `X-Request-Id` of the response). The dialogue is open.
- `859-03-same-number-without-nono-digit.png` — `+551176543210`, without the ninth digit:
  the same `409` and the same sentence. There is **a** line in the bank with the number.

## Findings that are not from the lot (without own image)

- **"Internal error" warning once in Calendar**, right after reloading. Measured in
  Kong from Supabase location: `POST /rest/v1/rpc/fn_user_role_in_org` → `502` in the same
  second, with the machine at 130+ load. Did not reproduce within 5 subsequent reloads.
  Infra under load, not batch defect.
- **Calendar automation triggers are not issued when a person checks or
  confirms on the screen.** With each creation and confirmation, the server recorded
  `[agenda] gatilho de automação não foi emitido … new row violates row-level
  security policy for table "event_log"`. O handler grava em `event_log` with the
  session client, and the only INSERT policy in the table is the monitoring policy
  (`support_write_insert`). The lot didn't change this section, and at `main` it's the same.
- An appointment's dashboard shows "Sync Google — There are changes
waiting for synchronization" in an installation **without** Google configured
(`860-06-dashboard-of-pending-with-confirm-time.png`). The batch just reformatted
this line.

## What these images DO NOT prove

- That `/admin/meta`'s server action refuses anyone who is not a platform admin — a
screen does not render for it; the action itself is covered by unity.
- The actual message delivery from Meta (signed POST) and the connection of a number
real official.
- O Google Schedule as an occupation, on any of the days.
- AI marking only on the grid: there is no AI key in this environment; covered by
`tests/unit/person-branding-grade-outside.test.ts`.
