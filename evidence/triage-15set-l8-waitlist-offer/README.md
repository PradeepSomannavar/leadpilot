# Screen test of fitting through the panel door (#858) — 15/Sep/2026

The QA of batch 8 marked #858 as **SCREEN FAILED**: the server accepted that a
one of the team scored outside the grid, and no screen reached there
(`evidence/triage-15set-l8/858-02-dashboard-offers-only-time-full.png`). This folder is
proof of the missing door: "Other time" on the dial panel.

Branch `triagem/lote-8-encaixe-na-tela`, tested on SHA **`0c71973d4`** (worktree
cleaned out of this folder, which was not yet versioned).

**Environment, as close as possible to a newly installed VPS:**

- Supabase location at **Postgres 17**, own design (`l8-encaixe`, ports 5832x),
  seat reset (`supabase db reset`) and assembled **only by `supabase/baseline.sql`**
  (`ON_ERROR_STOP=1`), without migrations. Realtime and PostgREST restarted after
  baseline, as in CI.
- Cipher key seeded to `private.app_secrets`, like `install.sh` does.
- Owner created by `scripts/bootstrap-owner.ts`; onboarding completed **on screen**,
  skipping the optional. Journey published on the screen (Team › Service: Monday,
  08:00–18:00, `America/Sao_Paulo`) and type "1 hour consultation" (60 min) created in
  Settings › Calendar. With 60 minutes, the Monday schedule is a full hour.
- `next build` with `.env.e2e` (exit 0) + `next start` on port 3031. **Without Google,
  no AI key, no Resend.**
- Chromium from Playwright with `timezoneId: America/Sao_Paulo`, `locale: pt-BR` and
  `--lang=pt-BR` (it is the browser interface language that formats the
  `<input type="time">`; without it the field would appear as "10:30 AM"). The scripts
  they refused to run if Supabase wasn't `127.0.0.1:58321`.
- Measurements per tool (`getBoundingClientRect`, `scrollWidth`), never by eye.
  Today is Tuesday, September 15th; the days used are **Monday 21** (with grid) and **Sunday 20**
  (no published time).

## The journey, as the business owner would do (1440×900, clear theme)

- `02-dashboard-offers-other-time.png` — New schedule › Monday 21: the panel
  lists only busy hours (08:00 to 17:00, ten times) and, below them, "Other
  time" (within panel and window: 827–863px versus panel at 468–876). O
  Sunday 20th is clickable. On the grid, measured in the same step, the 10:30 block follows
  disabled and the 10:00 free: the grid has not changed.
- `03-other-time-1030-confirming.png` — "Another time" › 10:30 › Use: the same
  confirmation as usual, "Monday, September 21 at 10:30". The Confirm button
  ends at 875px, inside the panel (876).
- `04-marked-1030.png` — Confirm: `POST` with `starts_at` `2026-09-21T13:30:00.000Z`
  → `201`, and "Marked." On the bench: `10:30-11:30`, `confirmed`, `created_by_kind=user`,
  `source=ui` (read at `America/Sao_Paulo`).
- `05-grade-shows-the-waitlist-offer-1030.png` — "See in the calendar": the card "1 hour consultation,
  10:30 at 11:30" starts at the same height as the 10:30 block (728.5px in both; the one for
  10:00 is at 704.5).
- `06-rejection-by-top-of-waitlist-offer.png` — another insertion, 10:45, on top of the one at 10:30:
  `422 agenda_horario_indisponivel`. The panel remains at "confirming", it does not say
  "Marked.", and shows above the Confirm the route phrase: "This timetable is already
busy in the attendant's diary — due to another appointment or Google Calendar." The
  field continues with 10:45. Decline at 777–831px and Confirm at 843–875, both
  inside the panel. At the database there is only one appointment on the day.
- `07-sunday-without-grade-waitlist-offer-0915.png` — with the panel still open, Sunday 20: no
  schedule list (0), the warning "No schedules published this day." and the field already
  open at the top of the column, with the 10:45 she had typed. Changed to 09:15 and
  confirmado: `201`, database `09:15-10:15`.
- `08-reschedule-for-other-time-1115.png` — Next › Reschedule your appointment
  10:30: the "Reschedule" panel is the same, with "Other time" › 11:15.
- `09-grade-shows-rescheduled-1115.png` — Confirm: `PATCH` with `starts_at`
  `2026-09-21T14:15:00.000Z` → `200`; the card "11:15 at 12:15" on the grid and the bench with
  `11:15-12:15`.

## 400px, dark theme

- `10-400px-dark-other-time.png` — the stacked panel, "Other time" field
  open at 12:30. `document.scrollWidth` 400 = `clientWidth` 400, dialog 399 = 399,
  no off-screen elements, `data-theme="dark"`.
- `11-400px-dark-confirming-1230.png` — Use: confirmation is carried to the view
  (Confirm at 387–431px in an 860 window), 400/400 again.

## Who can't score

- `12-read-only-without-other-time.png` — a person with role `viewer` ("Only
  reading") in the same panel: "Other time" 0, time field 0, Sunday disabled,
  and the schedules are still there. **Preparation, not proof:** this person was created
  via local Supabase admin API and linked by `INSERT` on `user_organizations`; the
  email invitation was not under testing.

## Confirm button out of range — found by test, and fixed

In the first round (SHA `25d09e34d`, with the fitting and without the repair) the refusal was
cut. Measured by choosing a time from the list: Confirm button was **full
outside the panel** at 1280×800 (started at 840px, panel ending at 776) and
1366×768 (821 versus 744), and cropped to 1440×900 (857–889 versus 876). The defect is
prior to fitting and applies to all markings: the panel has the height of the Sheet, which does not
rolls, and `overflow-hidden` cut without a bar.

After the repair (`0c71973d4`), with a refused fit on the screen, in the six widths:

| window | Confirm ends / panel ends | column of times before → after refusal | panel / Sheet (right) | click on Confirm |
|---|---|---|---|---|
| 1024×800 | 775 / 776 | 726 → 726 | 1007 / 1024 | aceito |
| 1280×800 | 775 / 776 | 966 → 966 | 1247 / 1280 | aceito |
| 1366×768 | 743 / 744 | 1052 → 1052 | 1333 / 1366 | aceito |
| 1440×900 | 875 / 876 | 1126 → 1126 | 1407 / 1440 | aceito |
| 1920×1080 | 955 / 1056 | 1606 → 1606 | 1887 / 1920 | aceito |
| 900×800 (empilhado) | 426 / 981 | 158 → 158 | 876 / 900 | aceito |

"Click accepted" is the `click({ trial: true })` of Playwright, which checks whether the point
gets the click. `document.scrollWidth` = `clientWidth` on six. In one version
intermediate the times column jumped 9px to the right when the refusal
appeared; the "before → after" column is the measurement that no longer skips.

## What these images DO NOT prove

- **Event from Google Calendar occupying slot** — no real Google.
- **Browser in a different zone than the journey zone.** The time entered becomes an instant
by the spindle that the panel shows (covered by `tests/unit/calendar-waitlist-offer-in-dashboard.test.tsx`,
with São Paulo and Tokyo close to midnight). But the panel and the grid write the
times in the **browser** zone — this is prior to this delivery. With both
different time zones, the confirmation would show a different time than the one entered; here the two
they were `America/Sao_Paulo`.
- Unpublished journey and time query with error hiding the option: just for
component testing.
- Attendant Role (`agent`) and support follow-up: the screen rule is
`papel >= agent`, equal to the route floor; only the owner (admin) and `viewer` were seen.
- Drag an appointment outside the grid: it remains without a port, on purpose.
