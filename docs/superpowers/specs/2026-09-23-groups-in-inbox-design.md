# Groups of WhatsApp in inbox: history and manual response

**Date:** 09/23/2026 · **Status:** design approved, implemented

## Problem

Group messages do not appear in chat. `lib/waha/ingest.ts` discards all `chatId` that
ends in `@g.us`: this is `CLAUDE.md`'s "Groups: SKIP CRM binding" doctrine, and also the
`CONVERSAS_IGNORADAS.groups = true` filter on WAHA (`lib/waha/client.ts`), which cuts out the
groups already at the origin.

The real use case is **customer groups**: the team needs to see the history of these
groups and respond there, manually. **AI never responds in groups.**

## Design decisions

1. **Minimal cropping, in the core.** The issue #1428 proposes a groups module with
   moderation, of around 10 thousand lines. This drawing only covers history and response
   manual, reusing conversation and message; moderation is out (see "Outside this version").
2. **Only the chosen groups enter.** A list of allowed groups by connected number. O
   default is off.
3. **Visibility through the mechanism that already exists (output 1).** The group is a conversation
   common, and `fn_can_view_conversation` decides who sees it. A group without an owner is seen by
   all attendants in `own_and_unassigned` mode, which is the default. An assigned group
   to someone follows the attribution rule. **There is** no list of attendants per group in this
   version.
4. **Approach A:** reuse `conversations` and `messages` (with `is_group`), not a
   parallel subsystem.

## Facts measured in the code that the drawing uses

- The sending already addresses the group: `sendMessageHandler` call
  `adapter.resolveRecipient({ isGroup, groupChatId, … })`
  (`app/api/v1/messages/_handler.ts`).
- Agent engine already skips group (`lib/agent-engine/edge/crm/drain.ts`, "hard rule
  #12"), and `lib/ai/dispatcher/index.ts` reads `is_group`.
- `conversations.is_group` and `conversations.group_chat_id` exist in the baseline and
  **no one records** them today. The constraint `conversations_unique_per_contact_session`
  already includes `group_chat_id`.
- `conversations.contact_id` and `messages.contact_id` are **NOT NULL**.
- **The WAHA filter is per session and is all or nothing.** `ignore.groups` does not choose a group:
  with a group connected, all groups of the number reach the webhook, and our side
  Discards those that were not chosen. Cost measured at #1428: 17,970 events and 89 MB
  in an installation.
- Capacity `groups` is in the channel array (`lib/channels/capabilities.ts`): `full`
  on WAHA, `limited` or `none` on other channels.
- Consumers of `message.received` registered today: `workers/ai-response-worker`,
  `workers/ai-sentiment-worker`, `lib/followup/reactivity.handler`,
  `lib/campaigns/resposta.handler`, `lib/notifications/push.handler` and the trigger
  follow-up return (`lib/followup/gatilho-retorno.ts`), plus automation rules
and the output webhooks (`message.received` in the rules editor). **The complete list is out
  of a sweep on the plane, not of this sentence.**

## Reading findings for the plan (adjustment approved on 09/23/2026)

1. **Database triggers in `messages` and `conversations`.** Of the 11, two react badly to groups:
   - `fn_request_channel_routing`, called by `trg_conversation_routing_requested` and
     `trg_service_reopened_routing`, **would assign the group to a single attendant**, and that
     breaks exit 1. Skips `is_group`.
   - `fn_emit_message_event` would issue `message.received`, and this would trigger AI, follow-up,
     campaigns, automations, webhooks and sentiment. For group conversation, he starts
     emit **`message.group_received`**. Today's consumers don't listen to this event,
     So the protection only applies to one point, including for future consumers. Just
     `lib/notifications/push.handler.ts` starts listening to him.
   - `fn_service_inbound` (demand) already skips group. Service lock, review
     context, agenda and campaign are neutral.
2. **WAHA's client reverses the filter.** `WahaClient.compatibleSession` treats
   `ignore.groups = false` as incompatible session, and `convergirConfigDaSessao` rewrites
   `CONVERSAS_IGNORADAS`, with `groups: true`. The two start to treat the key `groups`
   as **property of this functionality**: they accept both values and preserve it. Only the
   new method, which turns groups on and off, writes to it.
3. `contacts.wa_identity` is generated and only produces `phone:` and `lid:`, and `fn_upsert_wa_contact`
   not suitable for groups. The group contact is created by the groups service, and its id
   is at `channel_session_groups.contact_id`.

## Part 1: data

A new migration, with `NNNN` chosen on the spot
(`pnpm checar:colisao-de-migration`), and the complete triple: the file in
`supabase/migrations/`, the idempotent appendage at `supabase/baseline.sql` and the line at
`MANIFEST.md`.

1. **Table `channel_session_groups`**
   - Columns: `id uuid pk`, `organization_id uuid not null` (FK, `on delete cascade`),
     `channel_session_id uuid not null` (FK), `group_chat_id text not null`,
     `subject text`, `enabled boolean not null default false`, `enabled_at timestamptz`,
     `enabled_by_user_id uuid`, `created_at`, `updated_at`.
   - `unique (organization_id, channel_session_id, group_chat_id)`.
   - RLS: members of the LEEM organization (`channel_session_groups_select`, via
     `fn_user_org_ids()`). **Only the service role writes** (decided in the review
     final, 09/23/2026): there is no policy or writing grant for `anon`/`authenticated`.
     `manager` turns on and off via the API, which requires the role, confirms the filter and audits.
2. **Column `contacts.kind text not null default 'person'`**, with
   `check (kind in ('person','whatsapp_group'))`.
   - Every contact that already exists becomes `person` by default, without backfill.
   - The "group contact" is `whatsapp_group`: `display_name` = group name,
     `wa_identity` = `group_chat_id`, and **no** phone.
3. **Group sender:** `messages.metadata.group_sender = { name, phone | lid }`,
   validated by a unique Zod schema (anti-pattern #6: no screen reads the path of the
   jsonb without this schema). No contacts are created per participant.

Nothing that already exists is changed.

## Parte 2: ligar e desligar grupos

- **"Groups"** button on the number card, under Connections. Only appears when
`capabilitiesOf(provider).groups !== "none"` and when the role is `manager` or greater.
- Opens the list of groups for the number, read instantly by the channel adapter. Reading the
groups and changing the filter are at `lib/channels/`, because the doctrine does not allow
  no feature names the provider.
- **Turning the first group** of a number makes `ignore.groups = false` that session, with
a warning on the screen, once, about the volume. **Turning off the last one** does
  `ignore.groups = true`.
- **Failure closed:** if WAHA does not confirm the filter change (the post-condition is re-read,
as #1428 taught: WAHA responds 200 for an operation that did not happen), the key
**doesn't stay on, and the screen shows the error.
- Every power on and off writes a line to `api_audit_log`.
- **Out:** the history prior to the moment of calling.

## Parte 3: entrada, inbox e resposta

**Entrada** (`lib/waha/ingest.ts`):

- Group not linked: discards, like today.
- Group connected:
  - `upsert` of the group and conversation contact (`is_group = true`, `group_chat_id`);
  - the message is recorded with `group_sender` taken from `p.author`, never from `p.from`;
  - media through the same path as individual conversations.
- Idempotence continues `unique(organization_id, external_id)`. The message with
`fromMe` enters as outbound, without duplication.

**Inbox:** "Group" label in the list, the sender's name on each balloon received, and a
"Groups" filter.

**Answer:** the normal flow of human submission across the screen, no change.

**Never fires with group** (each line is a guard with test):

| Ask | Behavior |
|---|---|
| AI agent (drain, dispatcher, response worker) | Jump. Already jumping today; wins explicit test |
| STOP / opt-out detection (`lib/opt-out/deteccao.ts` on entry) | **Does not record `is_blocked`** in the group contact |
| Business/lead creation and post-entry effects (`lib/leads/pos-entrada.ts`) | Does not create |
| Automation rules and outbound webhooks at `message.received` | They don't fire |
| Follow-up (reactivity and return trigger), campaigns and routing | Ignore |
| Sentiment and handoff by sentiment | Ignore |
| Lists, search and export of contacts | `kind = 'whatsapp_group'` is left out |

## Part 4: tests, proof and limits

**Tests**, each one sabotaged to prove that they fail:

- **Input:** group off is discarded; linked group generates conversation and message with the
  sender; `fromMe` does not duplicate.
- **`test:db`:** isolation between two organizations in `channel_session_groups` and in
  group chat; the baseline appendix in install and update.
- **Guards:** one test per table row "never fires".
- **Lock against forgetfulness:** a scan of handlers registered in
  `message.received` and `contacts` queries that list people. new consumer
  without treating the disapproved group, in the same model of debt that only shrinks used in
  `tests/unit/admin-client-filtra-organizacao.test.ts`.
- **On/off:** the WAHA filter changes only in the first and last groups; the failure of
  WAHA keeps the key off.
- **Permission:** the attendant receives 403 when calling a group, via the API.

**On-screen test** (DoD 12), in the local environment, with a number and a **test group**
created for this:

1. turn on the group;
2. cell phone message appears in the inbox with the sender;
3. response via inbox arrives in the group;
4. "stop" in the group doesn't block anything, and the AI doesn't respond;
5. turning off the group stops new messages from coming in.

Evidence at `evidence/`.

**Outside this version:** previous history when calling; list of attendants per group (the
output 2, which touches `fn_can_view_conversation`); moderation, members, and create or leave
group (the scope of #1428); groups on channels `limited`; **export and anonymization LGPD
of the group participant who is NOT a CRM contact** (see below).

**LGPD — group messages.** The group message lives in the contact's conversation
PLACEHOLDER of the group, and the author only exists in `messages.metadata.group_sender`
(`{name, phone, lid}`). For those who are **already a CRM contact**, anonymization achieves these
mensagens: the trigger for the turn of `is_anonymized` (`fn_redigir_conversas_ao_anonimizar`,
migration 0391, redefined in 0482) — where BOTH paths pass, the formal request
(`fn_lgpd_cascade_redact_contact`) and the record button — match the author over the phone
(`fn_telefone_variantes`, with and without the ninth digit) **or** by lid (`contacts.wa_lid`),
read from the contact's OLD line, and redacts body, media (the file goes into
`storage_redaction_queue` before the column is cleared) and `metadata` — `group_sender`
including —, preserving timestamps, and resets the preview of the group conversation. The export
(`lib/lgpd/export-collector.ts`) delivers the same messages in
`group_messages_authored`, `data.json` and in a separate section of the PDF. Watched by
`tests/invariants/lgpd-alcanca-mensagens-de-grupo-do-contato.test.ts`.

**The participant who is not a contact remains without a path.** He has no record or request
LGPD on this screen, and finding it would require searching for a loose phone/lid, outside of a holder —
change of design, not forgetfulness. The label is the responsibility of the
controller, which operates the number; if the participant becomes contact later, the cascade
it reaches from there (marriage is at the time of the request, not at the time of the message).

**Reversal:** turning off all groups returns the number to the current state (`ignore.groups =
true`). The recorded history is saved; Deleting it is another, deliberate decision.

**Known risk:** `lib/waha/ingest.ts` is a hot spot for change; the group deviation
is isolated to `lib/groups/ingest.ts` to reduce conflict.

## Definition of Done applicable

- Typecheck, lint, `lint:channels`, `test:unit` completo e `test:db`.
- Triple migration.
- Audit log on and off.
- RLS tested.
- Fragment in `.changes/` with impact `capacidade_nova`.
- Destination: **core**. By the extension doctrine question, this could be extension:
If no organization connects the group, the common operation continues in its entirety. But extension
today there can be no code, table or screen (`docs/specs/extensions-declarativas-v1.md`),
and this change needs all three and touches message input, which is the core. That's why
it is **off by default**, group by group.
- Screen with port (the button is inside Connections, which is already in the navigation).
- Proof on screen.
