# Wave 0 — CRMV0 · visual baseline · 2026-07-24

Evidence produced by **@QAVivo**. The official handoff is written by the conductor (§10);
this file is the index of evidence, to be cited there.

## How the evidence was produced

`tests/capture-wave-0.ts` — own browser (`chromium.launch`), viewport
**1440×900**, against the **3020** dev server.

Path taken, **entire per click**, as a user:

1. `/login` → enter **manager** email and password (`e2e-manager@deskcomm.test`);
2. go to `/app/inbox` → click on **Kanban** in the side menu;
3. in the list of pipelines, click on the line **"CRM Vivo — Clínica"**;
4. board loaded → captures.

The script also covers **admin** (`E2E_USER=admin`), which has forced MFA TOTP:
6-digit code is entered digit by digit into the slot field — `fill` does not fire
the handlers and the button are disabled; the form auto-submits on the sixth digit.

No direct URL navigation; no API or bank assertions were handled
as proof.

## Captures

| Archive | What it shows |
|---|---|
| `wave-0-board-before.png` | Entire board (fullPage, 1440×900), 10 leads in 4 columns — **the Wave 2 baseline** |
| `wave-0-card-before.png` | Close-up of the card "Clínica Vitalis — implants" |
| `wave-0-card-title-long-before.png` | Close-up of the 123-character title card |
| `wave-0-navigation.png` | Pipeline list — the board reachable by click |
| `wave-0-board-before-full.png` | Previous capture (viewport 1600×1000), kept as reference |

## Measurements (by tool, not by eye)

Height of each card on the board, in px:

| Height | Card |
|---:|---|
| 116 | Marina Costa — whitening |
| 119 | Rogério Paiva — initial assessment |
| 143 | Vitalis Clinic — implants |
| 143 | Andrade Family — 4 treatments |
| 143 | Bruno Tavares — superior protocol |
| 143 | Caio Ribeiro — toothache |
| 143 | Patrícia Nunes — fixed prosthesis |
| 145 | Helena Marques — adult orthodontics |
| 154 | Grupo Odonto Sul — corporate contract |
| 154 | Vitalis Clinic — complete package… (123 chars title) |

**min 116 · max 154 · variation 38px on 10 cards.**

The tallest (154px) is **2-line title**; the lowest (116px) is **no tag**.
Today height is a function of content — exactly what Law B of §5 prohibits.

This is the number that Wave 2 has to clear: Law B of §5 requires **constant height**.
Today the card grows with the data — 2-line title adds height, missing value subtracts.

## Seed matrix, checked at the bank

`scripts/seed-crm-live.ts` run **3× in a row**: same ids, same board — idempotent.

| Requirement | Status | Evidence |
|---|---|---|
| minimum 8 leads | PASS | 10 leads |
| spread across stages | PASS | 4 of the 6 internships occupied |
| lead with human owner | PASS | 8 with owner |
| lead WITHOUT owner | PASS | 2 without owner |
| lead with null value | PASS | "Rogério Paiva — initial assessment" |
| title ≥ 120 characters | PASS | 123 characters |
| lead with 8 tags | PASS | "Andrade Family — 4 treatments" |
| cooling (pops `expected_duration_hours`) | PASS | Bruno Tavares 150h > 72h · Helena Marques 480h > 96h · Patrícia Nunes 60h > 48h |
| stages with declared window | PASS | 24h / 48h / 72h / 96h |
| does not collide with `seed-e2e-kanban.ts` | PASS | pipeline and own securities |

## Baseline observations (not bugs — they're the "before")

1. **Height is not constant** (38px variation) — Wave 2 target.
2. **Tags are on the card** ("first-consultation", "implant", `+5`) — §5 says go to
hover, leaving just **one** canonical tag as a 6px point.
3. **Null value does not break** — the "Rogério Paiva" card simply omits the line
value; `R$ 0` nor `NaN` does not appear. But it is *this omission* that shortens the card (119px).
4. **123-character title does not break the layout** — truncates into 2 lines with an ellipsis.
5. **Nothing on the card says who is cooling down.** Bruno Tavares (150h) and Helena Marques
(480h, and without an owner) look the same as the others. In the metro test, today you can see
*who owns it*, but **no** *which cards demand attention* — it's the gap that the slot
(Wave 2) and CORE 5 (Wave 7) exist to close.
6. **Console: HTTP 429** (`Too Many Requests`) on 1–2 resources during board load.
It didn't prevent rendering. Registered for observation — if reappears under e2e,
becomes a rate limit finding.

## What was left behind

- **Delivery 1 was not written by me.** `scripts/seed-crm-live.ts` already existed when
I went to record (mtime 18:06). I didn't overwrite it — rule 1 of §10 says stop and talk.
My role became **verifying** the seed, not rewriting it.
- **"Compact" Density was not exercised** — it is a Wave 2 scenario, outside of this order.
- **`axe-core` did not run in this wave** — Wave 0 does not change UI; enter the first wave
that touches the card.
