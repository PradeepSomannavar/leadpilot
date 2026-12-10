# On-screen test of batch 10 of the sorting — 15/Sep/2026

PRs #882 and #883 from @webtecnica (issues #878 and #879), in the integration
`integracao/triagem-15set-l10`, tested on SHA **`ca13073ea`** (clean worktree; this
folder is the only new thing). Control at `origin/main` **`a0c88136a`**, in a worktree
detached itself, removed at the end.

**Environment, as close as possible to a newly installed VPS:**

- Supabase local on **Postgres 17.6**, own project `qa-l10` (ports 6032x), CLI
  2.95.4 (CI pages 2.117.0). Bench assembled **only by `supabase/baseline.sql`**
  (`ON_ERROR_STOP=1`, exit 0), without migrations. PostgREST and Realtime restarted
  after baseline. The two functions of migration 0260 exist, `security definer`,
  with EXECUTE only for `authenticated`, `service_role` and `postgres`.
- Cipher key seeded to `private.app_secrets`, like `ensure_encryption_key` from the kit.
- Owner created by `scripts/bootstrap-owner.ts`; onboarding completed **on screen**,
  skipping the optional. **No Google, no AI, no Resend.**
- `next build` with a handwritten `.env.e2e` for this stack (**exit 0**, 112 s) +
  `next start` on 3041. `main` was built the same way (**exit 0**, 132 s) and
  served in 3042 against the SAME bank — it doesn't call new functions, so the bank
  with the 0260 appendix it doesn't change its path.
- Chromium from Playwright with `timezoneId: America/Sao_Paulo`, `locale: pt-BR`,
  `--lang=pt-BR`, 1440×900, clear theme. The scripts refused to run if `.env.e2e`
  do not point to `127.0.0.1:60321`. Measurements per tool (count of
  `data-testid`, `aria-label`, GET body, `getBoundingClientRect`), I never look at it.
- Today is Tuesday, September 15th. Days used: **Thursday 17** (off), **Friday 18** (control),
  **Monday 21** (Google event).

## Screen preparation

- `00-working-hours-until-23h.png` — Team › Service › Edit Owner hours: Monday to
  Friday, 08:00–23:00, `America/Sao_Paulo`. **Declared:** the staging script ran
  twice by mistake and the second pass added five "Mon 08:00–18:00" windows
  (this is what the table at the bottom still shows). They were removed by the trash can.
  own dialogue before this capture; `PATCH` returned `200` and the bank kept the
  five windows from 08:00–23:00 and nothing else.
- Settings › Agenda › New type: "30 minute session", 30 min, who answers Owner
  (`201`). With 30 minutes, the night has 9:00 pm, 9:30 pm, 10:00 pm and 10:30 pm.
- `882-01-slack-thursday-17-the-day-all.png` — Days without service › 17/09 › "off" ›
  Close this day: `201`, bank `2026-09-17`, `0..1440`, `is_unavailable = true`, on
  owner's schedule.
- `883-01-invitation-attendant-link-in-screen.png` — Team › Invite members, role
  `agent`: `201`, and without Resend the screen shows the copyable link. The link was opened in a
  browser without session › "I don't have an account yet" › Create account › confirmation email
  read in Supabase's local box › link › the Attendant goes to Inbox. Bank:
  `atendente.l10@qa.local` with `role = agent` in the same organization. **No steps
  script or SQL.**
- `883-preparo-google-do-dono.sql` — the SQL that simulates the owner's Google (there is no Google
  real): one `calendar_connections` `healthy` with `last_sync_at = now()`, one
  `calendar_connection_calendars` which counts for conflict with coverage from 09/01 to
12/31, and a `calendar_external_events` `confirmed`/`opaque` on **Monday 21, 10:00–11:00**
  with the sensitive title "Private cardiologist - exercise test". Before each
  round, `last_sync_at` of the two tables was renewed to `now()`, because
  `fn_google_coverage` marks partial coverage after 30 minutes. In rounds the GET
  returned `google_cobertura_parcial: false`, `fontes_defasadas: []`,
  `agenda_externa_nunca_lida: false`.

## #882 — day off does not offer evening hours

- `882-02-thursday-17-slack-without-time.png` — Agenda › New schedule › Session of 30
  minutes › Thursday 17: `data-disponivel="false"`, list of times with **0** buttons,
  "No schedule published for this day." and the "Other time" field already open (the
  of the team continues to exist, by design). In the GET of the month, **0** times fall in the day
  17 location.
- `882-03-friday-18-control-offers-21h.png` — Friday 18th, on the same panel: 30 times,
  from 08:00 to 22:30, and the 21:00 button exists (GET: `21:00` = `2026-09-19T00:00Z`, already in
  next UTC day).
- **The day panel does not specify the repair.** The same journey on `main` gives the same
  screen: `main-882-02-thursday-17-slack-without-time.png` (0 times on Thursday) and
  `main-882-03-friday-18-control-offers-21h.png` (30 on Friday). The cause is measured in the
  GET: the panel asks for the month from NOW (`de=2026-09-15T11:04Z`), and the search for
  UTC date of `de` already reaches the exception of the 17th. The defect only appears when the window
  starts **after** 00:00Z the day after the block.
- **The case that discriminates, on the screen:** the owner opens the panel **at 9:05 pm on the same day
  off** (browser clock on 17/09 21:05 −03:00; the server's clock follows the real one,
  and the evening times of the 17th are in the future for both of them). GET comes out with
  `de=2026-09-18T00:05Z`.
  - `main-882-04-thursday-17-slack-open-the-2105.png` — in `main`, the fifth 17 appears
    as a day with vacancy: **21:30, 22:00 and 22:30** offered, on a full closed day.
    It is the defect of #878.
  - `882-04-batch-thursday-17-slack-open-the-2105.png` — in the lot, the same farm: **0**
    schedules, "No schedules published this day.". Friday the 18th continues with 30 and with
    21:00, in both trees.

## #883 — the Attendant sees the owner's occupation of Google

- `883-02-attendant-second-21-without-10h.png` — logged in as Attendant, New appointment ›
  30-minute session (type where the owner is responsible) › Monday 21: 28 times;
  between 09:00 and 11:30 09:00, 09:30, 11:00 and 11:30 appear — **10:00 and 10:30 do not appear**
  (count 0 of the two `data-testid`). The GET of the month confirms: nothing between 10:00 and 11:00.
- `883-02-attendant-waitlist-offer-1015-rejected.png` — "Other time" › 10:15 › Use ›
  Confirmar: `POST` with `starts_at 2026-09-21T13:15:00.000Z` → **`422
  agenda_horario_indisponivel`**. Above Confirm: "This time slot is already occupied at
  attendant's diary — through another appointment or through Google Agenda." Refusal occupies
  777–831 px and Confirm 843–875, inside the panel (876). "Marked." does not appear. A
  phrase **does not** cite the title (search for "cardiolog"/"esfor" in the refusal and on the page
  entire suite: false).
- `883-03-owner-second-21-without-10h.png` and `883-03-owner-waitlist-offer-1015-rejected.png` —
  logged in as owner, the same response: 10:00 and 10:30 off the list, fit 10:15 with the
  same `422` and the same sentence.
- **Control at `main`**, logged in as Attendant:
  - `main-883-attendant-second-21-offers-10h.png` — Monday 21st offers **10:00 and
    10:30** (GET: `10:00` = `13:00Z`, `10:30` = `13:30Z`), above the owner's event.
  - `main-883-attendant-waitlist-offer-1015-marked.png` — the 10:15 slot is **accepted**:
    `201`, "Marked.", and the bank wins `21/09 10:15–10:45`, created by the Attendant, in the
    owner's schedule, on top of her personal commitment. It is the defect of #879.

## Privacy (issue #892) — only measured, nothing fixed

- `892-01-attendant-week-20-26.png` — Schedule as Attendant, week 20–26: **0**
  occurrences of "Busy", and the event title is neither in the text nor in the HTML of the
  page (including attributes and server payload). The same in Day and Month views. O
  `GET /api/v1/agenda/agendamentos` of the week returns **0** items to her.
- `892-02-owner-week-20-26.png` — as owner: **1** "Busy 10:00" block on Monday
  21, without title in the text or HTML; GET returns 1 item with `titulo: "Ocupado"`.
- `892-03-attendant-grade-second-21-10h.png` and `892-04-owner-grade-second-21-10h.png`
  — the "Times free from" grid on Monday 21st: the 10:00 and 10:30 blocks are locked
  for both, but the reason differs. Owner: "there is already an appointment at this time".
  Atendente: **"outside the times you published"** — wrong sentence twice: a
  journey is not hers, and 10:00 is within the published journey.
- **Diagnosis via API, not screen proof:** with anon key and session token
  Attendant (they both live in her browser), `GET /rest/v1/calendar_external_events`
  and `GET /rest/v1/calendar_selected_external_events` return the **title**
  "Private cardiologist - exercise test". `calendar_connections` returns `[]`.
  The new RPC `fn_agenda_ocupacao_google_do_dono` returns only start, end,
  `transparency`, `status` and `connection_status`; call only with the anon key, `42501
  permission denied`. In other words: the screen does not leak the title, the REST leaks it — for any
  member of the organization.

## Quick regression

- `regr-01-owner-waitlist-offer-1115-marked.png` — as owner, "Another time" › 11:15 on
  Monday 21st (free): `201`, "Marked.", "with Owner"; bank `21/09 11:15–11:45`,
  `confirmed`, `created_by_kind = user`, `source = ui`, in the owner's diary.
- `regr-02-admin-meta-loads.png` — `/admin/meta` as platform admin: `200` in
  1649 ms, "Official Meta API for this installation", "Never configured here.",
  no response 5xx. **Open by typing the URL** (the port via the menu was tested on the
  lot 8).

## Defects found — none in batch code

1. **The Attendant opens "New appointment" and the screen says that she does not have permission, and that
   the commitment is to "You".** `GET /api/v1/team` responds `403` to the role
   `agent`; the list of people in the Agenda is empty and the panel drops to the reserve
   `{ nome: "Você" }` (`app/app/agenda/_client.tsx:670-671`). The toast "You don't have
   permission for this action." appears when opening the Calendar. The appointment goes to the calendar
   of the owner (the route resolves the owner by type) — only the screen lies about who with. Equal
   at `main`. Visible in `883-02-attendant-second-21-without-10h.png` and
   `main-883-attendant-second-21-offers-10h.png`.
2. **The Attendant's grid does not show the occupation of the owner's Google, and explains the block
   travado com a frase errada** (item acima, `892-03-attendant-grade-second-21-10h.png`).
It is the same cause of #879 in two readers that the batch did not touch: the seed of
   `app/app/agenda/page.tsx` e `GET /api/v1/agenda/agendamentos`
(`app/api/v1/agenda/agendamentos/route.ts`) still reach events via embed
`calendar_connections!inner`, which RLS hides from `agent`. Fixing is deciding what
that the Attendant can see from the owner's personal agenda — #892's question —, then
It gets reported, not fixed. The sentence in `main` **was not measured** (there at 10:00
was free for her).
3. **Inaccurate copy on a closed day:** Thursday off says "No schedule published
on this day." — the owner published; she closed the day. Previous to the lot.

## What these images DO NOT prove

- Google Real schedule (OAuth, synchronization, event coming from Google): occupancy was
seeded by SQL.
- The AI agent path (MCP tool) and write validation for those who are not
person, where #878 also lived: only the team screen was exercised.
- Gerente (`manager`), `viewer`, 400 px e tema escuro.
- The local mailbox renders `__APP_NAME__` in the confirmation body — this is
the raw Supabase local template; the VPS kit was not used here.
