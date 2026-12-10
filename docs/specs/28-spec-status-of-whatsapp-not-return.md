# Spec 28 — Message status does not go back, and invisible bubble does not come out

Status: **PROPOSAL**. Two defects measured on a production 1.89.0 installation,
on 10/26/2026 between 10:30 am and 11:05 am (Brasília), with read-only consultation and
always filtered by `organization_id`. References to the code cite the symbol;
the lines were checked in main `40db34708` (24/10/2026).

## The problem, in two sentences

1. Unofficial WhatsApp delivery notice arrives **out of order or repeated**
   (bursts of old notices) and the system **records the last one that arrived**, not the
   more advanced: message read returns to "delivered", delivered returns to "sent",
   and the **error** warning (`ack = -1`) returns a message already sent to
   "sending" — which 5 minutes later becomes the critical alert "a response not
   arrived at the customer", with the wrong orientation ("check connection").
2. The empty bubble lock uses `trim()`, which does not remove characters from
   invisible formatting (`U+200E` and the like): an AI response made from just one
   invisible character passes through and reaches the customer as a blank bubble.

## What was measured

| # | Measurement (last 30 days, outgoing messages) | Organization A (1st) | Organization B (2nd) |
|---|---|---|---|
| M1 | Read (`read_at` filled in) with `status` below `read` | **118** of 694 | **112** of 1,907 |
| M2 | Delivered (`delivered_at` filled in) with `status` `sent`/`sending` | **141** | **69** |
| M3 | With `ack = -1` | 4, all `failed / send_timeout` | 18, all `failed / send_timeout` |
| M4 | From AI with a body without any visible characters | 2 | 1 |

Details showing the cause:

- **M1 in burst:** of the 95 "read but with status delivered" messages from
  organization A, 51 had `delivered_at` rewritten on 10/14 between 11:15 am and
  11:17 am; their `delivered_at` was, on average, **4 days later** than `read_at`.
  It is the pattern of old notices being resent at once (number reconnection), each
  one overwriting the state and time.
- **M3, case of 10/26:** three reminders went out at 08:00 with `status = sent` (there are
  `message.sent` on `event_log` at 08:00:42, 08:01:00 and 08:01:43, and
  `external_id` filled in). In one of the conversations, the company's robot responded
  **3 seconds later** — the message arrived. Then `ack = -1` arrived;
  `ackToStatus(-1)` returns `"sending"`; o `recover-stuck-messages` (runs every
  5 min, `docker/scheduler/entrypoint.sh`, and cut to `created_at`, which already
  was more than 2 h) dialed `failed / send_timeout` at 10:30 and 10:40 and opened two
  critical warnings — that is, the retracement occurred between 10:25 and 10:30 and between
  10:35 and 10:40 (the exact time of the warning is not recorded). A
  connection was `WORKING` and the worker was up all the time.
- **M4, case of 10/26 08:01:43:** the automatic welcome message from
  company started with `U+200E`; the agent responded with a bubble of
  length 1 containing only `U+200E`. In JavaScript, `"‎".trim()` is
  `"‎"` (length 1), then the `if (body.trim() === '')` latch on
  `inbound-turn.ts` (result `corpo_vazio`) did not stop it.

Where is each cause in the code:

- `ackToStatus` (`lib/types/messaging.ts`): `ack >= 3 → read`, `>= 2 →
  delivered`, `>= 1 → sent`, **any other (including -1) → sending**. Unique
  consumidor: `handleAck` (`lib/waha/ingest.ts`).
- `handleAck` writes `{ ack, status }` with no condition on the current state, and
  rewrites `delivered_at`/`read_at = now` with each warning `>= 2`/`>= 3`.
- The Zernio channel is already doing the right thing (`lib/channels/zernio/ingest.ts`): the update of
  status has `.not("status", "in", "(read)")` ("does not downgrade") and the time of
  outcome is recorded once (`carimbarHoraDoDesfecho`, `.is(coluna, null)`).
- Bubble: the `corpo_vazio` latch on `inbound-turn.ts` and the `splitMessage`
  (`lib/agent-engine/agent/split-message.ts`, `trim()` + `filter(s => s !== "")`)
  compare with empty string after `trim()`.

## What changes

### 1. The WhatsApp warning only moves the status forward

In `handleAck` (`lib/waha/ingest.ts`), with the same ruler as Zernio:

- **Order:** `sending < sent < delivered < read`. The status update only happens
  when the new state is **more advanced** than the recorded one (condition in the
`UPDATE`, on the current line — do not read and then write). `failed` can
  advance to `delivered`/`read` when the device confirms delivery/reading
  (ACK 2/3), preserving the recovery already existing in main. ACK 0/1 does not prove
  delivery and does not recover the failure. Delayed error after this confirmation
  downgrades the message or issues another fault.
- **Hours:** `delivered_at` and `read_at` are written **once** (`is null`);
  `read` without `delivered` before stamps both with the same time (like Zernio).
- **Error warning (`ack = -1`):**
  - Message still `sending` or `sent` (never confirmed as delivered) → `status
    = failed`, `error_code = 'ack_error'`, `error_message` with the text of the sentence
    below, and `emitirFalhaDeEntrega` (`lib/messaging/delivery-failure.ts`, the
    same contract `message.failed` as shipping, Meta and `recover-stuck`) with
    `erro.codigo = 'ack_error'`. Never returns to `sending`.
  - Message already `delivered` or `read` → status does not change (device confirmed);
    the recorded `ack` does not regress either.
- **Sentence** in `FRASES_DE_FALHA` (`lib/channels/failure-phrases.ts`), with `es`:
  `ack_error`: "WhatsApp returned an error for this message after
  accept it. It may be that she has arrived; check the conversation before
  resend."
- `ackToStatus` stops returning `"sending"` to `-1`: starts returning
  `null` (or the equivalent type) for "does not change status", and his comment
  documents the WAHA values (-1 error, 0 pending, 1 server, 2 device,
  3 read, 4 heard).
- **Warning at Central:** `ack_error` DOES NOT open the warning "did not reach customer"
  (that one is from `recover-stuck`, and remains the same for the submission that never came out). A
  failure is visible in the conversation bubble, in the sentence, and in the event
  `message.failed`.

### 2. Bubble with nothing visible won't come out

- Single function `semConteudoVisivel(texto)` (in `lib/agent-engine/agent/`, at the
  side of `split-message.ts`): true when the text, without spaces and without
  characters from the Unicode category **Cf** (formatting: `U+200B`–`U+200F`,
  `U+2060`, `U+FEFF`, …), is empty — `/^[\s\p{Cf}]*$/u`.
- The lock `corpo_vazio` of `inbound-turn.ts` now uses this function instead
  from `body.trim() === ''` (same response to the model: "the text was empty").
- `splitMessage` discards bubble for which the function is true, in addition to the
  empty today.

## Outside this spec (on purpose)

- Why WhatsApp returned an error 2h30 after accepting: WAHA did not save
  registration of that window; the fix here is for the system to not lie about the state.
- Correct the statuses already regressed in the database (M1, M2): historical data; the spec
  prevents it from continuing. A data migration that reconstructs the status from
  from `read_at`/`delivered_at` is a question to the maintainer in the PR.
- The agent repeats the company's automatic message (seen on 10/23): it is conduct
  from the agent, it does not stop shipping.

## Slices (one PR, one commit per slice)

1. `fix(whatsapp): o aviso de entrega não faz o status voltar para trás` —
`handleAck` monotonic and times recorded once.
2. `fix(whatsapp): erro do WhatsApp depois de aceitar vira falha com o motivo
   certo` — `ack = -1`, `ack_error`, wording and `message.failed`.
3. `fix(ia): bolha só com caractere invisível não sai` — `semConteudoVisivel`,
locks `corpo_vazio` and `splitMessage`.

## How to prove it

- **Unit, with sabotage** (each one turns red without the repair line):
  - `read` recorded + warning `ack = 2` late → continues `read`; `read_at` and
`delivered_at` do not change.
  - `delivered` + aviso `ack = 1` → continua `delivered`.
  - `sent` + `ack = -1` → `failed / ack_error` and `message.failed`; never
    `sending`.
  - `delivered` + `ack = -1` → remains `delivered`, no `message.failed`.
  - `read` without `delivered` before → both recorded times are the same.
  - `semConteudoVisivel("‎")`, `("​\n ")`, `("﻿")` return true;
    `("ok")`, `("👍")` falsas.
  - `send_message` with body `"‎"` returns `corpo_vazio`; `splitMessage`
does not return invisible bubble.
  - Isolation: the warning update continues filtering `organization_id` (test
with two organizations and the same `external_id`).
- **Channel lint:** `ack_error` does not load provider name
  (`pnpm lint:channels`).
- **In the original installation, after deployment:** repeat M1–M4 only to
messages created after update (meta: zero new regressions, zero
`send_timeout` with `ack = -1`, zero invisible bubble).

## Destino

**Core.** Channel and sending behavior, no new key, no migration
schema, no new screen.

— Paulo Lima Jr
