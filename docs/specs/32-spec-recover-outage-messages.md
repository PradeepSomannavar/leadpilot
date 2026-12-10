---
title: "Technical Spec 32 — When the number returns from a drop, the conversations for the period come in on their own (only for those who already have a record)"
parent: 00-prd-master.md
type: spec
scope: channels (WAHA), history import, Central
status: draft
version: 0.3.0
owner: arquitetura
created_at: 2026-10-28
related:
  - 28-spec-status-do-whatsapp-nao-volta.md
---

# Spec 32 — When the number comes back from a drop, the period conversations come in alone

Status: **PROPOSAL**. The code cited is that of `main` in `f13d26f6b` (28/10/2026). The state was
measured on that day in a production installation, with reading only, always filtering by
`organization_id`, in an organization with an active number WAHA.

## O problema, em duas frases

1. When the number drops (the connection goes to `FAILED` and only returns with a new QR), the company continues
answering on the cell phone. Nothing that enters or leaves during this period reaches the CRM, not even after the
number back. The channel server has these messages, but no one searches for them.
2. The import of the history, which already exists, searches for these messages, but only when someone presses the
button. And she brings **everyone**: she creates a record for each number she spoke to on her cell phone. Who wants
just completing CRM customer conversations does not have this option.

## What was measured

### At the database (an organization, last 30 days, 10/28/2026)

| # | Measurement | Result |
|---|---|---|
| B1 | Outputs from `WORKING` of the number, by the pair of `channel_session.status_changed` (`from_status = 'WORKING'` until the next `to_status = 'WORKING'`) | 147: **142 less than 10 s**, 3 between 10 s and 1 min, **2 around 24 h** |
| B2 | The 2 long falls | The two went through `FAILED → STOPPED → STARTING → SCAN_QR_CODE` and only came back with a new QR |
| B3 | Messages in CRM during the most recent drop (24 h) | **0** |
| B4 | Messages on the channel server in the same period (read by the WAHA API: list of chats, then the last 100 messages from each chat with activity) | **at least 7 conversations and 26 messages**: 16 received and 10 sent by the device. 6 of the 7 people already had a live record in the CRM |
| B5 | Messages received by the webhook late (`created_at − sent_at`), other than those imported | 741, all below 5 s. None arrived late after 142 short restarts |
| B6 | Preview of the 30-day import, via the screen, in the same connection | "At least 225 conversations, 186 messages, 1 audio and 9 images", because it includes those who do not have a record |
| B7 | Session configuration on WAHA | `noweb.store = { enabled: true, fullSync: true }` ("Save pre-link history" on) |

Leitura: the drop that loses message is the **long** one, which ends in a new pairing (B1–B3). O
seconds restart left no trace of loss (B5). Recovering just the CRM records would have brought
the 26 messages from 6 conversations, not the 225 conversations from the entire import (B4, B6).

### In code

| # | Fact | Where |
|---|---|---|
| C1 | The import has the states `previa → rodando → concluida \| erro \| cancelada`; the route only changes state and cron runs one round per minute | `app/api/v1/channel-sessions/[id]/historico/route.ts`; `app/api/v1/cron/historico-import/route.ts`; `lib/channels/history/rodada.ts` |
| C2 | The request only accepts `dias ∈ {30, 90, 180, 365}`. The window is "from `desde` until now": there is no end (`até`) and no filter for who enters. The database repeats the rule in CHECK `dias in (30, 90, 180, 365)` | Zod `corpo` on route; `importacoes_de_historico` at `supabase/baseline.sql`; `rodada.ts` (`desde: ... - imp.dias * SEGUNDOS_POR_DIA`) |
| C3 | For each chat, the round calls `fn_upsert_wa_contact`, who finds the form by `wa_lid` and then by phone (with and without the ninth digit) and, **if he doesn't find it, creates** the form (`source = 'whatsapp'`) | `rodada.ts`, `garantirContatoEConversa` |
| C4 | Before recording, the round asks `fn_titular_apagado_a_pedido` and skips the conversation of those who requested deletion | `rodada.ts` |
| C5 | Imported message takes `metadata.historico_importado = 'true'`, and migration 0760 cuts using this key: does not reopen conversation, does not open demand, does not issue `message.received`/`message.sent`/`message.outbound`, does not call IA | `lib/channels/history/mapear.ts`; 0760 block at `baseline.sql`; fence `tests/invariants/historico-importado-nao-dispara.test.ts` |
| C6 | Repeated message is not entered twice: the round consults before recording the candidate spellings of `external_id` (see C19), and `messages_org_external_id_unique (organization_id, external_id)` takes the race | `mapear.ts`; `supabase/baseline.sql` |
| C7 | Only one import `rodando` per connection: partial unique index `importacoes_de_historico_uma_rodando_idx` | `supabase/baseline.sql` |
| C8 | The status switch writes `channel_sessions.status` and the trigger outputs `channel_session.status_changed` with `from_status`/`to_status`. **No code consumes this event**: it is born `done`, in the "registration" list | `lib/waha/ingest.ts` (`handleSessionStatus`); `fn_emit_channel_session_status_changed`, `fn_event_log_e_registro` in baseline; `git grep -n "channel_session.status_changed" origin/main -- lib app workers docker` returns nothing |
| C9 | Anyone who reacts to the number today does not search for a message: close the Central notice (`sincronizarSaudeDaConexao`), resend departures `queued` (`session-reconciler.ts`) | `lib/channels/health.ts`; `lib/agent-engine/edge/crm/session-reconciler.ts` |
| C10 | `last_status_change_at` is rewritten via multiple routes (reconnect, health scan). It's not useful to know "since when" | `app/api/v1/cron/channel-health/route.ts`, `channel-sessions` routes |
| C11 | Find the form over the phone **without creating**: `encontrarContatoPorTelefone` (variants, `is_merged_into is null`; see C16). For chat `@lid` without a phone, the round already has `resolvePhoneForLid` | `lib/channels/contato-por-telefone.ts`; `rodada.ts` |
| C12 | Central notices have `kind` in a single CHECK (`agent_inbox_items_kind_check`) | `supabase/baseline.sql` |

### Review code findings (checked)

| # | Fact | Where |
|---|---|---|
| C13 | Status CHECK only accepts `previa \| rodando \| concluida \| erro \| cancelada`; the unique index only covers `rodando`; cron only runs lines `rodando`; the screen's GET only reads the most recent import from the connection | `supabase/baseline.sql` (`importacoes_de_historico`, `importacoes_de_historico_uma_rodando_idx`); `app/api/v1/cron/historico-import/route.ts`; `historico/route.ts` (GET) |
| C14 | Cutting 0760 also removes the `message.received` that feeds the silent follow-up and campaign response; the "STOP" detection lives in the post-entry (`lib/channels/pos-entrada.ts`), which the round does not call | comment from block 0760 in the baseline; `lib/channels/history/rodada.ts` (header) |
| C15 | `fn_upsert_wa_conversation_importada` returns the existing conversation **untouched**: neither `last_message_at`, nor unread, nor owned | `supabase/baseline.sql` |
| C16 | `encontrarContatoPorTelefone` ignores the query error (error becomes "no record") and does not filter `is_anonymized`; round LGPD lock fails closed | `lib/channels/contato-por-telefone.ts`; `rodada.ts` |
| C17 | Immediately after a new pairing, `resolvePhoneForLid` returns `null` (the channel's `@lid` table is populated by activity) | `lib/waha/client.ts` |
| C18 | The health scan also records `status` (every 5 min), and the trigger emits the event at that time. Other writers (social media, voice) broadcast the same event | `app/api/v1/cron/channel-health/route.ts`; `docker/scheduler/entrypoint.sh`; `lib/channels/social/store.ts`; `app/api/v1/voice/sessions/pair/route.ts` |
| C19 | The `external_id` of the collection is not identical to that of the webhook (the suffix changes). What avoids repetition is the consultation by candidates before recording; the unique index is `DEFERRABLE` and only gets the race | `mapear.ts`; `rodada.ts` (`gravarMensagens`) |
| C20 | Central Warnings: `kind` in a single CHECK reconstructed by migration (about `tests/unit/kind-check-migration-x-baseline.test.ts`), policy by kind in `POLITICAS_DE_AVISO` (completeness charged at compilation), text in `lib/ai/agent-inbox-copy.ts`; deduplication is **not** general: only some kinds have their own unique partial index (e.g.: `agent_inbox_canal_pausado_aberto_unico`); the others depend on `not exists` of `insertInboxItem` (`lib/agent-engine/db/repository.ts`), which is running and does not update; the destination comes from `ref_kind` (connection leads to the Connections screen, admin only) | `lib/ai/inbox-destination.ts`; `supabase/baseline.sql` |
| C21 | `message.received` is consumed by the AI response worker, the sentiment worker, the push worker, the automations, the notification to the wallet owner, the ad conversion, the campaign response and the follow-up. The 0760 cut at `fn_emit_message_event` is all or nothing | `workers/ai-response-worker.handler.ts`, `workers/ai-sentiment-worker.handler.ts`, `lib/notifications/push.handler.ts`, `lib/automation/engine.handler.ts`, `lib/portfolio/aviso-ao-dono.ts`, `lib/conversions/clique-meta.handler.ts`, `lib/campaigns/resposta.handler.ts`, `lib/followup/reactivity.handler.ts` |
| C22 | At `23505` (message already recorded), the webhook only reaccelerates the pipeline and returns: does not apply opt-out, does not mark the conversation, does not dispatch the agent | `lib/waha/ingest.ts`, block "inbound already ingested" |
| C23 | `channel_sessions.phone_number` is only recorded by GET of the connection (opening the Connections screen); `handleSessionStatus` and health scan don't record | `app/api/v1/channel-sessions/[id]/route.ts`; `lib/waha/ingest.ts`; `app/api/v1/cron/channel-health/route.ts` |
| C24 | `importacoes_de_historico.dias` is `not null`, and the CHECKs of `dias` and `status` are inline and unnamed | `supabase/baseline.sql`, `create table if not exists public.importacoes_de_historico` |

## What changes

### 1. The import gains "CRM contacts only" and a window with an end

- **New scope**: `todos` (today's) or `so_crm`. It is chosen in action `previa` and is valid for
  `importar` from that same line.
- With `so_crm`, the channel conversation only enters if the chat matches a **live record** of the organization:
  `is_merged_into is null`, `is_anonymized = false` and without deletion request (C4).
  - Marriage uses, in this order: the `wa_lid` of the form; the chat phone number; the telephones that
    own messages bring (`remoteJidAlt`); `resolvePhoneForLid` (which may be empty soon
    after a new pairing, C17). Phones compared to ninth digit variants.
    Every query filters `organization_id` from the import.
  - **Closed failure:** error in querying the form for the round with `erro` (such as the LGPD lock),
    never becomes "no record" (C16). That's why the search doesn't use `encontrarContatoPorTelefone` as is.
  - Does not create a record and does not change the found record (neither name nor `source_metadata`). Chat without registration
    account at `mensagens_ignoradas`.
  - Chat ignored by the scope **does not spend** the conversation cap per round (`TETO_PADRAO`): only
    conversation that comes in counts. Without this, a recovery of 6 conversations out of 200 chats would take
    tens of minutes.
- **Window with end:** the import now has `desde` and `ate`. The manual continues "from N days until
  now" (`dias` filled in, `desde`/`ate` empty). The automatic (item 2) uses `desde`/`ate` and leaves
  `dias` empty.
  - The channel client only filters `timestamp >= desde` on the server (`lib/waha/client.ts`); `ate` is
    **local** filter, in the round, and the cut message continues counting at `lidas` (the offset of the
    cursor depends on it).
  - Round does not write message outside `[desde, ate)`.
- **Preview:** respects the scope. `calcularPrevia` starts to receive the administrator client and the
  `organization_id` to solve the chips. With `so_crm`, only count what would marry; the resolution of
  `@lid` spends from the same call limit as the preview (100).
- **Screen:** option **"CRM contacts only"**, on by default; the preview shows the scope number
  chosen.
- Repeated does not enter (C19); group and status are left out; only image and audio download; admin only
  start the manual.

### 2. Coming back from a fall triggers recovery on its own

- **Drop** = the `channel_session.status_changed` pair of a connection: the output
(`from_status = 'WORKING'`) and the next lap (`to_status = 'WORKING'`) of the same
  `channel_session_id`. Never `last_status_change_at` (C10).
  - Only drop of **5 minutes or more** (B1, B5).
  - Events can come from the webhook or health scan, which are up to 5 minutes late
    (C18). Therefore the window starts **10 minutes before** the exit event and **ends at the exit event.
    back** (`ate` = moment of the back event, never after). What arrived between the real return and
    the delayed event came via the live webhook. A margin forward would make the recovery record
    first a live message, and the webhook, when seeing the repeated (`23505` in `lib/waha/ingest.ts`),
    it would not apply the effects or call the agent: the message would remain unanswered.
  - Every fall becomes **an** import. Overlapping windows do not merge: the message repeated
    does not enter twice (C19), and joining the window of an import that has already started would move the
    cursor (`rodada.ts` sets `desde` in the first round).
  - Fall without return still doesn't trigger anything.
- **Whoever fires:** the cron `historico-import` (which today only reads `importacoes_de_historico`) gets a
  step before rounds:
  - reads `event_log` **per operating organization** (the index is `(organization_id, event_type,
    created_at desc)`), `event_type = 'channel_session.status_changed'`, with the **event back**
    in the last **7 days** (a fall whose return is older is not recovered alone; `event_log`
    there is no purge, C8);
  - the `channel_session_id` of the payload is event data: only valid if it exists
    `channel_sessions.id = payload.channel_session_id and organization_id = event_log.organization_id
    and provider = 'waha' and archived_at is null`;
  - connection from another provider (social networks, voice) does not work.
- **The number needs to be the same.** The `phone_number` of the events **doesn't** prove this: the webhook and the
  health scan does not record the number; who records is the opening of the Connections screen. That's why the
  drop import starts with the connection number at that moment, and **before starting** the cron
  reads the number live (`getVerifiedSession` + `numeroObservadoDaSessao`, `lib/channels/numero-observado.ts`)
  and compares with the ninth digit variants:
  - equal → follows;
  - different → the import becomes `cancelada` with the reason "the connection number has changed", and opens the
    notice of item 4;
  - could not read (channel out, error) → continue `aguardando` and try on the next pass; if
    spend **60 minutes** without being able to, `cancelada` with the reason, and the warning. Never start without
    confirm.
- **One per drop, guaranteed in the database:** the import stores the output event id
  (`evento_de_saida_id`), with partial unique index. Two passes at the same time do not create two
  (`23505` treated as "already exists").
- **Wait:** new status **`aguardando`** (CHECK change, from `StatusDaImportacao` to `rodada.ts`
  and route transitions). The import of the fall is born `aguardando`. Cron promotes it with
  `update ... set status = 'rodando' where id = ... and status = 'aguardando'`, and the `23505` of the index
  `importacoes_de_historico_uma_rodando_idx` (another one already `rodando` on the connection) leaves the line
  `aguardando` for the next pass, no error.
  - `cancelar` accepts `aguardando`.
  - While the drop is `aguardando` or `rodando`, manual import of this connection is
    unavailable (the route already responds 409, "An import is already in progress"). The screen says this and
    shows ongoing recovery; GET starts reading the most recent manual **and** the one from the fall
    open, instead of just the most recent one (C13).
- Connection with "Save history" **off**: there is nothing to search for. No imports; open the
  notice in item 4 with the reason.
- Scope always `so_crm`. Origin recorded `queda` (those that exist become `manual`).
- Audit: automatic start records `channel.historico_import_started` with system actor
  (`actorUserId` absent) and `origem = queda`; the end is already audited by cron. Only audit when created
  import (passed without new drop not audited).

### 3. The retrieved message has the effect of "the customer responded", without an automatic response

The 0760 cuts everything from an import of months (C5, C14). Fall recovery **also does not issue
`message.received`**, because this event is the trigger for whoever responds and notifies: the
response from the AI (`workers/ai-response-worker.handler.ts`), the sentiment one (paid call from
model), push, customer automation (`lib/automation/engine.handler.ts`), notification to the owner of the
portfolio and ad conversion. The 0760 cut is all or nothing; there is no cut per consumer.

That's why the drop round, after recording each **received** message, calls **directly** only the
effects of "the customer responded":

| Effect | In recovery from the fall | Who does (the same as ingestion) |
|---|---|---|
| Detection of "STOP" (`lib/opt-out/deteccao.ts`), with the blocking and closing of businesses and demands from those who asked to stop | **wheel** | `aplicarOptOut` in `lib/channels/pos-entrada.ts` (today private: export an entry with only the allowed effects) |
| Campaign response | **wheel** | `avaliarCampanha` (`pos-entrada.ts`) and `aplicarRespostaNaCampanha` (`lib/campaigns/resposta.ts`) |
| Silence follow-up stops, because the customer responded | **wheel** | `applyReactivityEvent` (`lib/followup/reactivity.ts`) with the event line mounted in memory, without writing to `event_log`, and `aplicarTextoNosFollowups` |
| The conversation goes up in the box: `last_message_at` (with `greatest`, so an older message does not go down the conversation), preview and unread (+1 per received received) | **wheel** | `marcarConversaComMensagem` (`lib/channels/marcar-conversa.ts`) |
| AI responds, agent dispatch, router, sentiment, new demand, automations, outbound webhook, push, notice to owner, conversion | **no** | `message.received` is not output; `pedirDespachoDoAgente`, `abrirDemanda` and `drenarEventosDoInbound` are not called |

Rules of the same effects on ingestion, which recovery repeats:
- channel paused: no effect (`idsDosCanaisDesativados`, `lib/channels/desativado.ts`, the ruler
  single);
- personal contact (`is_personal`, spec 21): no effect, as in `pos-entrada.ts`;
- message **sent by the device** (`fromMe`) recovered enters the conversation and has no effect, but
  counts as "the team responded" to the notice in item 4.

The conversation that **didn't** exist is born as it is today (`fn_upsert_wa_conversation_importada`: closed and
ownerless, C15). The person who notifies the team about it is the "unresponsive customer" notice in item 4.

The **manual** import is as it is today (cuts everything, no effect).

### 4. Whoever needs to know gets to know, and the bond closes

Two new `kinds` at Central. Each enters:
- no single CHECK `agent_inbox_items_kind_check` (the reconstruction block that the baseline already has,
  about `tests/unit/kind-check-migration-x-baseline.test.ts`);
- in the union `InboxKind` (`lib/agent-engine/db/repository.ts`), in `POLITICAS_DE_AVISO`
  (`lib/ai/inbox-destination.ts`, completeness charged in compilation), in the text
  (`lib/ai/agent-inbox-copy.ts`) and in sound by kind (about `tests/unit/sons-dos-avisos.test.ts`);
- with **its own partial unique index** `(organization_id, ref_id) where kind = '<kind>' and status =
  'open'`, como `agent_inbox_canal_pausado_aberto_unico`. O `not exists` de `insertInboxItem` no
  is enough: it is running and does not update.

Warnings:
- **Recovery Summary** (`ref_kind = channel_session`, ref = the connection; goes to the
  administrator, like the other connection prompts). One open per connection: new drop with warning
  still open **updates** the same warning (new code, an upsert on the unique index). Texts:
  - concluded with messages: "We retrieved N messages from M conversations from the period in which the number
    was left out (<início> to <fim>)";
  - ended in `erro`: "Recovery of crash conversations stopped: <erro resumido>", with the shortcut
    to the Connections screen;
  - number changed, number not confirmed within 60 minutes, or "Save history" turned off: o
    reason, without import.
  - Completed with 0 messages: no warning. Closes when the administrator resolves it, or on its own
    when a subsequent recovery of the same connection completes.
- **Customer unresponsive when dropped** (`ref_kind = conversation`, ref = the conversation). Audience: who
  can see the conversation, minimal role `agent`, by the same destination as the conversation notices
  (`resolverDestinosDosAvisos`); there is no "owner" to send it to, because the recovered conversation may not
  have. One per conversation whose last message retrieved is from the customer and has no message from the team
  after it (not even through the device). It closes by itself when a response comes out in the conversation.

Schema (new migration, idempotent appendage at `supabase/baseline.sql`, line `-- manifest:`;
number by `pnpm checar:colisao-de-migration`):
- `importacoes_de_historico`: columns `escopo` (`todos | so_crm`, default `todos`), `origem`
  (`manual | queda`, default `manual`), `desde`, `ate`, `evento_de_saida_id` (unique partial index
  `where evento_de_saida_id is not null`), `numero_esperado`;
- `alter column dias drop not null`;
- the CHECKs of `dias` and `status` are **inline and unnamed** in the baseline, so the Postgres called them
  `importacoes_de_historico_dias_check` and `importacoes_de_historico_status_check`: `drop constraint
  if exists` by those names and `add constraint` with the same name. Vocabulary only grows
  (`aguardando` enters; none exits), and each constraint is defined only once in the baseline (about
  `baseline-constraint-reconstruida` and `migrations-nao-encolhem-vocabulario`). `dias`'S CHECK
  becomes `(dias in (30, 90, 180, 365) and desde is null and ate is null) or (dias is null and
  desde is not null and ate is not null and desde < ate)`. The existing lines fulfill both
  (all have valid `dias` and empty `desde`/`ate`);
- the two `kinds` and the two partial unique indexes.

Imports that already exist are `escopo = todos`, `origem = manual`. Fragment in `.changes/`.

## Outside this spec (on purpose)

- Bring those who do not have a record into automatic recovery.
- The AI responds to an old message.
- Meta and Zernio (do not have history import).
- Drop that returned before any status record (without the event pair, there is nothing to measure).
- Avoid the fall itself.
- Old video, document and sticker.

## How to prove it

Every case with the sabotage that makes you blush.

- **Scope `so_crm` (round unit, simulated channel):** chats that match by phone, by `@lid`
  with `wa_lid` on the form and with `remoteJidAlt` they enter; chat without a record, with a merged record, anonymized,
  with a request for deletion or from **another organization** does not enter; no token is created nor
  altered; Ignored chat does not spend the round cap. *Sabotage:* call `fn_upsert_wa_contact` at
  `so_crm` (token is born); remove the filter from `is_anonymized`; remove the organization filter.
- **Failed closed:** the token search returns an error → the round ends in `erro`, no message
  jumped in silence. *Sabotage:* use `encontrarContatoPorTelefone` as is.
- **Window:** message at `ate` or later it does not enter, and continues counting at `lidas`.
  *Sabotage:* ignore `ate`.
- **Preview `so_crm`:** with 3 chats and 1 form, the preview counts 1. *Sabotage:* count all.
- **Trigger:** even with 4 min → nothing; 6 min → 1 import `aguardando` with `desde` = output − 10 min
  and `ate` = return; the same pair in two simultaneous passes → 1 (single index); two falls
  overlapping → 2 imports, and the message from the common section enters once; `channel_session_id` do
  payload from another organization → nothing; connection `zernio_social` → nothing; back 8 days ago → nothing.
  *Sabotage:* use `last_status_change_at`; remove the unique index; remove the provider filter; read the
  `channel_session_id` without checking the organization.
- **Number:** live number different from expected (with connection `phone_number` **the same** on both
  events) → `cancelada` and 1 warning; illegible number → follows `aguardando`, and after 60 min
  `cancelada` and warning. *Sabotage:* compare the `phone_number` of the events.
- **Wait:** with a `rodando` manual, the drop one becomes `aguardando` (the promotion's `23505` does not turn
  error), the screen shows manual and recovery, and the fall starts when manual ends.
*Sabotage:* create the fall as `previa`.
- **Effects of the fall:** recovered message "STOP" blocks the contact; message retrieved for
pending silence follow-up and mark campaign response; the existing conversation rises and gains
unread; personal contact and channel paused: no effect. **And zero lines** of `message.received`,
`message.sent`, `message.outbound` and `ai_agent.dispatch_requested` in `event_log` generated by
recovery. *Sabotage:* leave the 0760 cutoff the same as `origem = queda` (the follow-up exits);
loosen the cut to `origem = queda` (`message.received` appears).
- **Race with the webhook:** message immediately after `ate` arrives via the webhook while the
recovery runs → recovery does not record it, and it receives the normal effects and dispatch.
*Sabotage:* `ate` = return + 5 min.
- **Notices:** completed with messages → 1 summary; second drop with summary open → same warning
updated; two simultaneous recordings of the summary → 1 line (single index); `erro` in the first
round → error warning; conversation with unanswered customer → 1 warning from her, which closes when she leaves
response; response by device recovered → no warning. *Sabotage:* do not issue a warning in
`erro`; remove the unique index.
- **Database (`tests/invariants`):** manual import continues without issuing an event (around 0760);
A's session doesn't matter anything to B (isolation guard); migration over existing lines does not
violates the new CHECKs.
- **Screen (Playwright):** "CRM contacts only" is on and the preview changes number when turned off.
- **Real test (real receiver):** drop the test connection for more than 5 minutes; by the device,
exchange messages with a contact who has a record and another who does not; reconnect. In a few minutes
those of the first appear in his conversation, those of the second do not, and the Central shows the summary.

## Destino

**Nucleus.** WhatsApp connection and history serve every niche, and only the nucleus sees the status change
of the channel. Rule: if no organization falls, nothing changes.

## Questions to the maintainer

1. The trigger is in the cron `historico-import` (which already runs every minute; today it only reads
`importacoes_de_historico`, and also reads `event_log` per organization), or becomes
consumer of `channel_session.status_changed`? The second option requires removing the event from the list of
record (`fn_event_log_e_registro`), where he is born `done`.
2. "Only CRM contacts" turned on by default changes the manual import for those who already used it. Accordingly?
3. To call the "client responded" effects without issuing `message.received`, `aplicarOptOut` and
`avaliarCampanha` need to leave `pos-entrada.ts` in an exported entry with only these effects.
Would you prefer that, or a marked `message.received` that every consumer learns to ignore?
