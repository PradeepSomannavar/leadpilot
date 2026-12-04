# Design — Connection Center WhatsApp + Channel Switcher in Inbox

Data: 2026-07-02 · Author: QA terminal "Assistant and Tests" (Lina)

## Problem

When a WhatsApp connection drops, there is no easy-to-find area to reconnect,
and you can only manage **one** channel. Inbox mixes conversations from all numbers.

## Acceptance criteria

1. User has an easy access area to check the health of connections,
   reconnect and connect new WhatsApp numbers.
2. Inbox has a channel switcher; when switching, the list shows **only** the
   conversations from the selected number — without mixing.

## Codebase findings (current state)

- Schema already supports multi-number: `channel_sessions` (1 line = 1 number WAHA),
  `conversations.channel_session_id` and `messages.channel_session_id` are `NOT NULL`.
  **No migration required.**
- Filter by channel in the inbox backend **already exists** end-to-end (Zod → route →
  handler `.eq("channel_session_id")` → hook). Only the UI is missing.
- `waha_session_name` is hardcoded as `org_<8chars>` — assumes 1 number/org.
- Client WAHA (`lib/waha/client.ts`) only has start/getStatus/send — no stop.
- QR flow + onboarding polling (`app/onboarding/connect-whatsapp/_client.tsx`)
  it is reusable.
- No health cron; `last_health_check_at` is never written (dead column).

## Solution

### Part 1 — Connection Center (`/app/connections`)
- Dedicated route in **sidebar** ("Connections" item with green/yellow/red **health sign**).
- One card per number: status badge (`WORKING`→green, `SCAN_QR_CODE`/`STARTING`→yellow,
  `FAILED`/`STOPPED`→red), phone, last check.
- **Reconnect** button (stop+start at WAHA; if logged out, reopens QR).
- Button **+ Connect new WhatsApp** → dialog with QR (pair new number).
- Health live: when opening/updating, consults WAHA per session and records
  `status` + `last_health_check_at` (fills the dead column).
- Gate: admin (follows the pattern of `settings/tenant/*`).

### Part 2 — Switcher in Inbox
- `<Select>` of channels at the top of the list (`InboxFilters`): "All numbers" + one per channel.
- Toggle injects `channel_session_id` into the filters → the list already filters (backend ready).
- Outbound sending **does not change** (number is inherited from the conversation). Alternator is for vision only.

## API surface (new, under `/api/v1/`)

| Method | Route | Function |
|---|---|---|
| GET | `/channel-sessions` | List of org channels (DB). Used by inbox, sidebar, center. |
| POST | `/channel-sessions` | Create new channel (unique name) + start at WAHA. |
| GET | `/channel-sessions/[id]` | WAHA live status + writes health to DB. |
| POST | `/channel-sessions/[id]/reconnect` | stop + start no WAHA. |
| GET | `/channel-sessions/[id]/qr` | QR proxy per session (`<img src>`). |

WAHA client: add `stopSession(name)`. Reconnect = stop + `startSession` (idempotent).
Session name for new channels: `org_<8chars>_<rand6>` (unique, saved in DB).

## Out of scope (YAGNI)

- Health reconciliation cron (health on-demand covers criteria).
- Number selection on send (inherited from conversation by design).
- Delete/archive channel (just connect/reconnect for now).

## Tests

- Typecheck + lint zerados.
- RLS isolation (channels from org B do not leak to org A) — endpoint filters `organization_id`.
- E2E: open central, see health; switch channel in inbox and confirm that conversations
they don't mix.
