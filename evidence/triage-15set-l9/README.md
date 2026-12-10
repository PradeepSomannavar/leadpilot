# On-screen test of batch 9 of the sorting — 15/Sep/2026

The images and records in this folder are the basis for the visual QA of the integration
`integracao/triagem-15set-l9`, tested on SHA **`cfdb43575`** (clean worktree,
`git status` empty before the first write to this folder).

**Environment, as close as possible to a newly installed VPS:**

- Supabase location at **Postgres 17.6**, own project (`qa-l9`, ports 5932x), database
mounted **only by `supabase/baseline.sql`** (`ON_ERROR_STOP=1`, exit 0), without the
migrations. Realtime and PostgREST restarted after baseline, as in CI.
- Cipher key seeded to `private.app_secrets`, like the `ensure_encryption_key` of
`install.sh` does.
- Owner created by `scripts/bootstrap-owner.ts`; onboarding completed **on screen**,
skipping the optional (WhatsApp, AI, pipeline, test, team).
- `next build` with `.env.e2e` — **exit 0**, 114 s — and `next start` on port 3041.
**No AI key, no Resend, no Google, no Meta, no Redis standing** (the `.env.e2e`
points Upstash to an empty port, like the CI).
- Chromium from Playwright with `locale: pt-BR`, `timezoneId: America/Sao_Paulo` and
`--lang=pt-BR`. The driver refused to run if `.env.e2e` did not point to
  `http://127.0.0.1:59321`.
- The VPS cron was imitated by a local loop that calls
  `GET /api/v1/cron/event-log-drain` with `Authorization: Bearer <INTERNAL_SECRET>` every
every 60 s — the same as `docker/scheduler/entrypoint.sh` installs on `crond`.
- Today is Tuesday, September 15th. The owner's journey was published on the screen (Team ›
  Atendimento: Wednesday and Thursday, 08:00–18:00).

## #877 — Calendar automations trigger when a person marks on the screen

In batch (SHA `cfdb43575`):

- `877-01-rule-when-time-marked-add-tag.png` — Webhooks › Automations ›
New automation: "When an appointment is booked" trigger, "Add tag" action
`marcou-pela-agenda`. The editor also offers "When a pending time is
confirmed"; the marking was used.
- `877-02-rule-enabled.png` — the rule starts paused and is turned on by the switch.
- `877-03-calendar-marking-marina-wed-16-10h.png` — contato "Marina Agenda" criado
through the Contacts screen; Agenda › New schedule › Marina › Wednesday 16 › 10:00.
- `877-04-marked-through-calendar.png` — Confirm: `POST /api/v1/agenda/agendamentos`
→ `201`, "Marked.". The event `appointment.created` was born in `event_log`
(read in the database, not written).
- `877-05-activity-rule-ran-success.png` — on the next cron tick
(05:28:56, `done: 1`), the Activity tab shows "Tag who booked an appointment ·
  Sucesso · Adicionar tag".
- `877-06-contact-with-to-tag-of-rule.png` — Contacts: Marina with the tag
`marcou-pela-agenda`.
- `877-lote-log-do-servidor.txt` — the entire batch `next start` log has **zero**
"automation trigger was not issued" and **zero** "violates row-level security
policy", and the cron ticks in which the event was drained.

**Positive control, at `main` (`b9bc24cf4`)** — own highlighted worktree,
`next build` exit 0 (111 s), `next start` on 3042 against **the same database**, with the
same rule linked:

- `877-control-main-01-marking-rui-wed-16-11h.png` — contact "Rui Controle Main"
  created by `main` screen; same panel, Wednesday 16 › 11:00.
- `877-control-main-02-marked-in-main.png` — `201`, "Marked.": the appointment is
  recorded.
- `877-controle-main-log-do-servidor.txt` — in the same second, the `main` server
  logs `[agenda] gatilho de automação não foi emitido … new row violates
  row-level security policy for table "event_log"`. In the database, none
  `appointment.created` for that appointment; the `main` drain and the batch drain are not
  find nothing (`scanned: 0`).
- `877-control-main-03-activity-only-to-execution-of-marina.png` — Activity continues
  with just one execution, that of Marina.
- `877-control-main-04-rui-without-tag.png` — Rui without a label.

The same probe (`grep` for the log phrase) that returns zero in the batch found the line in the
`main`: she's not blind.

## #871/#872 — notices in the Center

What was **SQL** and what was **code**, with the commands and logs, is in
`871-caminho-sql-x-codigo.txt`. Summary:

- **SQL:** the organization's channel WAHA (connecting requires real WAHA); and, for AI, a
  agent published on this channel and the dispatches `ai_agent.dispatch_requested` whose
  `contact_id` does not exist (the same scenario as the invariant
  `evento-morto-nao-inunda-a-central`). No SQL touched `agent_inbox_items`, nor did the
  status, attempts, or backoff clock of an event.
- **Code:** messages entered via `POST /api/v1/webhooks/waha/<token>` with
  HMAC SHA512, as the WAHA delivers — the actual intake recorded contact, conversation,
  messages and output the events. `media.persist_requested` died **down the drain
  cron**, trying to download from `WAHA_API_BASE_URL` (127.0.0.1:3999, where nothing listens):
  failures at 05:24:56, 05:26:56, 05:30:58, 05:38:59 and death at 05:55:00, on backoff
  actual 2/4/8/16 min. AI dispatches died **in real worker process**
  (`workers/agent-worker/main.ts`): five `drain: evento falhou` every ~32 s, the
  last `terminal: true`, for the FK of `job_queue`.

Imagens:

- `871-00-notification-center-before-of-thursday-attempt-empty.png` — with the media event in 3
  attempts, the Center (header bell › Warning Center) says "No warnings in
  open".
- `871-01-notification-center-notice-generic-dead-letter-event.png` — 19 s after the 5th failure:
  "critical · A processing has stopped trying (media.persist_requested)", body in
  Portuguese with the reason, and the only action is "Mark resolved". The word
  "reprocess" does not appear on the page (measured by text, `false`).
- `871-02-notification-center-notice-of-ai-and-generic-coexistem.png` — **with generic warning
  open**, the AI dispatch dies and the Central changes to "Open (2)": "The AI has stopped
reply to a customer message", with "Open Inbox and reply to conversations that
  are waiting", and the generic is still there. Two "Mark resolved" buttons;
  "reprocess" `false`.
- Dedupe, without its own image: **three** more dispatches with the same defect died
  at 06:00:58 (4 `dead` in total) and the Center followed with **a** warning from the AI and a
  generic (count by title in the database, in the text file).
- `871-03-notice-of-ai-marked-resolvido-generic-continues-open.png` — "Mark
  resolved" in the AI warning: `200`, "Open (2)" → "Open (1)", the generic
  intact.
- `871-04-after-of-resolvido-to-next-morte-reopens-the-notice-of-ai.png` — a new
  dead dispatch (06:03:37) reopens the AI warning: "Open (2)" again, and the old one
  is in Resolved. This is what the warning text promises ("mark it as resolved
  to be notified again").

**Readable, with exception:** the title and consequence are in clear Portuguese, but the
body carries the technical name of the event and the raw reason — `media_persist_v1: fetch
failed` e, no da IA, a frase inglesa do Postgres `insert or update on table
"job_queue" violates foreign key constraint …`. The generic title also takes
`(media.persist_requested)`.

**Fixed body, not title** (`d9a81523e`, branch `triagem/lote-9-qa-consertos`): o
body of the two dead event warnings and the `midia_nao_lida` of the permanent fault start
for what happened and what the person can do; the name of the event, the attempts and the
raw reason — without translation — are at the end, after "Technical detail, for those who may
suporte:". Proven by test (`tests/unit/notice-of-dead-letter-event-le-for-leigo.test.ts`,
and the permanent failure by the real worker at `tests/unit/media-derive-worker.test.ts`), **no
on screen**. The generic title continues with `(media.persist_requested)`: the invariant
`aviso-da-ia-nao-some-atras-de-outro-evento-morto` counts warnings by that literal title, and
pre-commit refuses to edit invariant.

**NOT MEASURED:** the warning `midia_nao_lida` that #872 starts to open when the
**derivation** (transcription/reading by AI) overflows by exception. Getting there requires
persisted media and a call to the AI provider that fails; without WAHA serving the
file and without an AI key (an invalid key would send a request to an external host),
there was no path. The "open warning" used in coexistence was `event_dead`
generic, not media.

## #875 — demo seed (`scripts/seed-automations-and-followups.ts`)

**(a) Remote destination:** `875-a-recusa-destino-remoto-sonda-de-rede.txt`. With
`NEXT_PUBLIC_SUPABASE_URL=https://exemplo-remoto.invalid`, clean environment (`env -i`)
and without `.env.local` on disk: **exit 2**, the refuse phrase, and the network probe
preloaded in the process (`875-a-sonda-rede.cjs.txt`: `fetch`, `http(s).request|get`,
`net.connect`, `dns.lookup`) registers only the local pipe of `tsx`. **Probe control:**
the same destination with `--permitir-remoto` (and a fictitious `.e2e-creds.json` in another
directory) registers `GET` and then `POST https://exemplo-remoto.invalid/rest/v1/automation_rules`
and the `dns.lookup` — the probe sees a request when there is one. `.invalid` does not resolve: none
real host has been reached.

**(b) Supabase location:** `875-b-seed-local-saida.txt` — `seed-e2e-credentials.ts` →
`seed-crm-vivo.ts` → the seed, twice (exit 0 both times; in the database, 3 rules, 3
executions and 4 inscriptions after the second).

- `875-01-seed-automations-three-rules-active.png` — logged in as `e2e-manager`, the tab
  Automations lists the three rules, all "Active", with trigger and number of actions.
- `875-02-seed-history-success-partial-failure.png` — Activity shows **Success**
  (2 hours ago: Add tag ✓, Assign to an attendant ✓), **Partial** (6 hours ago:
  the assignment ✗ with `user_not_in_org`) and **Failed** (1 day ago, "Who requests a quote
  gets tag": `TypeError: fetch failed`). Each execution lists the rule actions to be
  that belongs, and `user_not_in_org` is the error that `assign-owner.ts` actually returns.
- `875-03-seed-rule-vip-in-editor.png` — the VIP rule opens in the editor with the condition
  in the selector ("Lead tags contain vip"), not as an advanced field, and both actions
  filled.

**(c) Follow-ups:**

- `875-04-seed-followups-flow-active.png` — Follow-ups › Flows: "Resuming contact
  (demo)", Active, published version.
- `875-05-seed-followups-queue-with-the-enrollments.png` — Queue: the four inscriptions
  (Active, Awaiting response, Completed, Paused by human assistance), with the
  next shot in the two vivas.
- `875-06-seed-followup-dossier-with-trail.png` — **batch defect, reported and not
  fixed**, below.

### Defect: the track of a demo subscription is not coherent

Step by step: turn the chain of (b), enter as `e2e-manager`, Follow-ups › Queue ›
"Follow-up waiting for response".

1. The header says **Started 15/09/2026 05:31** (the `created_at` of the inscription, engraved
   now), and the track "What has already happened" starts on **12/09** and continues on **13/09** —
   steps before starting. The seed dates the events with `daqui(-(i + 2) * DIA)` and
   does not indent the `created_at` of the inscription.
2. The two lines come out as "Step registered by motor · code: enrolled" and
   "· code: node_entered" — the `default` of `lib/followup/events-readable.ts`.
   `node_entered` is not emitted by any code in the repository; `enrolled` just for
   `baseline.sql` missed appointment function.
3. The application is "Awaiting response" in "Resume contact", and the trail ends in
   "Wait 1 day", without any shipping steps.

It is the same class that the batch fixed in the automation history ("only executions
possible"), on the follow-ups side. Direction: generate the trail through the vocabulary that the
engine writes (`node_advanced`, `wait_started`, `action_sent`, `handoff_paused`,
`flow_completed`), consistent with the status of each registration, with `created_at` indented
to the first step — and take it to `scripts/lib/`, where a test can pass each
event by `descreveEvento` and reject the one that falls into `default`.

**Fixed in `5a83d292a`** (branch `triagem/lote-9-qa-consertos`). The engine records the
track through three ports — the tick (`engine.ts`), the send completion (`turn-bridge.ts`), and the
reactivity to human service (`reactivity.ts`) —, and manual registration is born **without**
step none (`enroll.ts`). The demonstration now has just this:

- state and track at `scripts/lib/demo-followups.ts`, with `event_type`, the
  payload and the idempotency key (`<nó>:<passos>`) that these ports write to, and
  `started_at`/`updated_at`/`completed_at` coherent with the track;
- the graph gained the "Wait for response" node (`match_reply`): the engine only writes
  `waiting_reply` in a node that waits for the client, then in a flow that ends in the message
  "Waiting for response" is an unreachable state;
- `tests/unit/demo-are-possible-followups.test.ts` reenacts each track with
  `runFollowupTick`, `completeTurnForEnrollment` and `applyReactivityEvent` on a bench
  in memory and requires the same steps and the same final state; checks that all code is
  literal of a module that inserts into `followup_enrollment_events` (found in the code) and
  that the screen translates it; and that the dates start from the beginning. Sabotage (forecast =
  observed): `node_entered` instead of `wait_started` → 6 red; first step
  2 days before the start → 5; "waiting for response" stopped at message node → 1.

Proof on screen, same construction of the app (`next build` as the `5a83d292a` tree, and the dossier screen
did not change in the repair), Supabase own location (`fx-l9-qa`, ports 5972x, Postgres 17.6,
only `baseline.sql`), `e2e-manager`, Chromium `pt-BR`/`America/Sao_Paulo`:

- `875-07-dossier-before-trail-impossivel.png` — the SHA seed `e0b68b70f`: "Started
  15/09/2026 06:26", track "code: enrolled" on 12/09 and "code: node_entered" on 13/09,
  "Waiting for response" in "Resume contact", 2 steps.
- `875-08-dossier-after-trail-of-engine.png` — the old flow lines deleted **from the
  disposable bench**, and the repair seed: "Started 13/09/2026 22:28", six steps in
  order from the beginning (Moved on → Started waiting → Moved on →
  Asked the agent to write the message → Message sent → Started waiting), the
  inscription on "Wait for response". No "code:" line. The other three dossiers
  opened by the same probe (text, no image): clock with 2 steps, paused with
  "Paused because someone took over the conversation" after waiting, completed with 8
  steps ending in "Flow completed · attempts have run out."

**Smaller, in the same output:** in the second round the seed prints "3 active rules, 0
runs in history" and "0 entries" with 3 and 4 in the database — counts what the round
recorded and says it is the state. And he tells you to look at the "Rules and Activity tabs"; the flap if
called "Automations".

**Fixed** (branch `triagem/lote-9-qa-consertos`, item 2 commit): the summary rereads the
database what exists after the round and says, next to it, how many the round created; and tell me to look
"Webhooks › Automations and Activity tabs" and "Follow-ups › Flows and Queue tabs" —
`tests/unit/summary-of-seed-says-the-that-exists.test.ts` reads these names from the menu
(`lib/navigation/catalog.ts`) and the `TabsTrigger` of the screens. Actual two-round output
in Supabase disposable place, with 3 rules, 3 executions and 4 database entries:
`875-09-seed-resumo-duas-rodadas.txt`.

## Batch 8 regression on combined tree

- `l8-regression-01-calendar-opens.png` — the Agenda opens, with the two appointments in
  Next.
- `l8-regression-02-other-time-1045-confirming.png` — New schedule › Thursday 17
› "Other time" › 10:45 › Use: "Confirm Thursday, September 17th at 10:45".
The Confirm button at 843–875 px, inside the panel (0–900), `scrollWidth` 1440 =
`clientWidth` 1440. Not confirmed, so as not to create another appointment.
- `l8-regression-03-admin-meta-loads.png` — `/admin/meta` returns `200` for the owner
and opens "Never configured here.".

## What these images DO NOT prove

- The `midia_nao_lida` warning for exception in the derivation (see above).
- An AI breakdown due to organic causes: the dead dispatch was prepared with a contact
non-existent. The path of death and warning is that of production; the cause, no.
- The "pending time confirmed" trigger by screen: there is no screen for a type to require
approval (measured in batch 8), and the marking covers the same `emit_event`.
- Reschedule and cancel via the screen triggering the corresponding rules.
- A Central at 400 px and in the dark theme.
