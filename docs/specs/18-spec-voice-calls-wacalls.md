---
title: Tech Spec 18 — Voice Call WhatsApp (WaCalls)
parent: 00-prd-master.md
depends_on: 01-spec-platform-base.md, 03-spec-whatsapp-waha.md, 07-spec-events-workers.md
version: 0.1
status: rascunho
date: 2026-09-02
owner: Daniel Henrique
related_rules: (no formal business rules yet — product decisions captured in §1.2 of this spec, no dedicated sub-PRD exists)
---

# Spec Technique 18 — Voice Call WhatsApp (WaCalls)

> New capability, outside the original scope of the MVP (`00-prd-master.md` §4). There is no dedicated sub-PRD — product decisions that would normally be there were made directly with the product owner and are recorded in §1.2. If the feature grows (recording, IVR, mass dialer), promote it to its own sub-PRD.

---

## 1. Overview

### 1.1 What is it

[WaCalls](https://github.com/JotaDev66/WaCalls) is a Go server + client React, MIT, which pairs an account WhatsApp via QR (library `whatsmeow`, INDEPENDENT of the session WAHA/NOWEB already used for the messaging channel) and allows 1:1 voice calling through the browser: microphone becomes PCM 16kHz over WebRTC data channel, the Go server encodes in MLow and injects it into the WhatsApp SRTP relay.

Not a message channel — does not implement `ChannelAdapter` (`lib/channels/adapters/*`). It is a live media session, treated as its own subsystem.

### 1.2 Closed product decisions

1. **Second linked device, risk accepted.** WaCalls pairs a separate session from WAHA on the same number. This is a second linked device from WhatsApp — additional ban risk, without the warm-up/throttle mitigation that the doctrine already has for WAHA (`docs/business-rules` W-*). **Accepted, opt-in by organization, never on by default.**
2. **Call recording (`record: true` from the WaCalls API) is OFF in the MVP of this feature.** Records voice = sensitive data LGPD, requires consent and entry into the redact cascade (`fn_lgpd_cascade_redact_contact`). The decision to call is for later, separately.
3. **Minimum mandatory UI: dial, answer incoming call, call in progress** (see §5).

### 1.3 Position in architecture

```
┌─────────────────────────┐                          ┌──────────────────────┐
│  Frontend Next.js       │   WebRTC (áudio direto)   │  WaCalls (Go)        │
│  - Discador             │◄─────────────────────────►│  - whatsmeow session │
│  - Toast chamada recebida│                          │  - pion WebRTC bridge│
│  - UI chamada em andamento│  SDP/controle via proxy  │  - SQLite (sessão)   │
└─────────┬────────────────┘                          └──────────┬───────────┘
          │ /api/v1/voice/*  (getUser + org check)                │ <call> stanza
          ▼                                                       ▼
┌─────────────────────────┐                            ┌──────────────────────┐
│  Backend Next.js        │──── event_log ────► worker │  WhatsApp relay      │
│  proxy server-to-server │     (SSE listener)         │  (SRTP)              │
└─────────┬────────────────┘                           └──────────────────────┘
          ▼
┌─────────────────────────┐
│ Postgres (Supabase)     │
│ - channel_sessions      │  (+colunas wacalls_*)
│ - voice_calls (nova)    │
│ - crm_lead_activities   │  (atividade type='voice_call')
│ - agent_inbox_items     │  (chamada perdida)
└─────────────────────────┘
```

**`wacalls` does not publish the control HTTP port on the internet.** The authenticated image requires `WACALLS_ADMIN_USER`/`WACALLS_ADMIN_PASSWORD` on boot and `WACALLS_API_TOKEN` on automation calls. The API is on the `internal` compose network, reachable by `app` and `worker`; only the audio UDP port is published. Sources: `docker-compose.prod.yml`, `lib/wacalls/client.ts` and `lib/wacalls/events-bridge.ts`.

---

## 2. Schema

### 2.1 `channel_sessions` — new provider

```sql
-- provider ganha 'wacalls' no vocabulário fechado (CHECK constraint existente)
alter table channel_sessions
  add column if not exists wacalls_session_id text,
  add column if not exists wacalls_jid text,
  add column if not exists wacalls_paired_at timestamptz;
```

Same pattern as `meta_phone_number_id`/`zernio_account_id` — provider-specific nullable columns in the same table, not a table separated by provider.

### 2.2 `voice_calls` (new)

```sql
create table if not exists voice_calls (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  channel_session_id uuid not null references channel_sessions(id) on delete cascade,
  contact_id uuid references contacts(id) on delete set null,
  wacalls_call_id text not null,
  direction text not null check (direction in ('inbound','outbound')),
  peer_phone text not null,
  -- Vocabulário do UPSTREAM (cmd/server/broker.go CallStatus) — passthrough
  -- literal, medido no código-fonte (não na doc do README, que não lista os
  -- valores). "Chamada perdida" NÃO é status próprio lá: é end_reason numa
  -- chamada sem answered_at.
  status text not null check (status in ('starting','ringing','connected','ended')),
  -- Vocabulário do UPSTREAM (internal/voip/core EndCallReason), sem CHECK —
  -- pode ganhar valor novo numa versão futura do WaCalls (doutrina DIRC).
  -- Conhecidos hoje: user_ended, declined, timeout, busy, cancelled, failed,
  -- do_not_disturb, unknown.
  end_reason text,
  started_at timestamptz not null default now(),
  answered_at timestamptz,
  ended_at timestamptz,
  duration_ms integer,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, wacalls_call_id)
);

create index if not exists idx_voice_calls_org on voice_calls(organization_id);
create index if not exists idx_voice_calls_contact on voice_calls(contact_id);

alter table voice_calls enable row level security;
create policy tenant_isolation_voice_calls_all on voice_calls
  using (organization_id in (select fn_user_org_ids()))
  with check (organization_id in (select fn_user_org_ids()));
```

`recording_url` **does not fit** in this version (recording off, §1.2 item 2). Add in own migration when the recording decision is made — avoids dead column today.

### 2.3 `crm_lead_activities`

`lead_id` is `NOT NULL` in this table — a call only becomes an activity if it is resolved for a **business (lead)**, contact is not enough. Reuse `resolveActiveLeadForContact` (`lib/leads/active-lead.ts`), already used for this exact problem (contact → active lead): `routed: true` writes `crm_lead_activities` (`source_module='voice_calls'`, `source_id=voice_calls.id`, `type='voice_call'`, `lead_id` resolved); `routed: false` (`no_open_lead`/`ambiguous_open_leads`) only updates `voice_calls`, without a line of activity — the same pattern that the rest of the system already uses to avoid kicking the wrong card.

`type` is open vocabulary (no CHECK — DIRC doctrine/`crm_lead_activities.type` exception), so `'voice_call'` enters as a shared constant in TS, not a loose literal string.

### 2.4 Migration + baseline

`supabase/migrations/20260902190000_0206_chamada_de_voz_wacalls.sql` + idempotent appendage in `supabase/baseline.sql` + line in `MANIFEST.md` — applied and tested 3× against the test project (install + 2 idempotent reapplications, exit 0). `lib/database.types.ts` already reflects the schema.

---

## 3. Service `wacalls`

### 3.1 Image and activation — CONFIRMED at `docker-compose.prod.yml`

The service uses the upstream image `ghcr.io/jotadev66/wacalls`, fixed by digest in compose. There is no image of oneself to rebuild. The service belongs to profile `voz`, turned off by default; `COMPOSE_PROFILES=voz` includes it in upcoming installation updates.

The API is authenticated. `WACALLS_ADMIN_USER` and `WACALLS_ADMIN_PASSWORD` allow booting; `WACALLS_API_TOKEN` is the credential shared by the service, the app and the worker. The installer and updater complete the missing secrets. `WACALLS_API_BASE_URL=http://wacalls:8080` points clients to the internal network.

### 3.2 Persistence and networking

The session is on volume `wacalls-data`, on `/data`. HTTP port 8080 is not published. Compose publishes only UDP, with the same port on the host and service, defined by `WACALLS_WEBRTC_UDP_PORT` (default 7881).

### 3.3 WebRTC Media

`WACALLS_PUBLIC_IP` must contain the public IP of the VPS, and the configured UDP port must be reachable by the browser. HTTP control goes through the CRM backend; the audio goes directly between browser and service. Caddy does not carry this audio.

Healthy HTTP state does not proof audio. The connection test requires a paired device and real participants; networks that block UDP may require a TURN relay, which is not part of this installation.

---

## 4. Backend — proxy and event bridge

### 4.1 Rotas `app/api/v1/voice/*`

They all require `getUser()` + organization verification (never trust `organization_id` of the body). Translate to server-to-server call in `http://wacalls:8080/...` — contract measured in the source code (`cmd/server/httpapi.go`, not in the README, which does not list the shapes):

| Rota DeskcommCRM | WaCalls | Body / resposta upstream |
|---|---|---|
| `POST /api/v1/voice/sessions/pair` | `GET /api/sessions` + `POST /api/sessions` — **and never `POST /api/sessions/{sid}/pair`** | `{name}` → `{id}`; creation already starts the pairing, and the QR arrives via SSE at `auth-state` (see §4.2). The upstream `/pair` switches the whatsmeow client without redoing the calling subsystem (`replaceClient` in `internal/app/session/session.go`), and the dialer is stuck with the disconnected client — the route was calling it since the first version of the feature (2026-09-08). Before deleting or creating, the route reads `GET /api/sessions`: paired session there (database delayed, worker restarting) is written to the database and responds `409 voice_already_paired`, is never deleted — deleting logs the device out. Session that never paired, and orphan not paired with the organization name (`org_<uuid inteiro>`), is deleted and recreated; session created without being able to register with the database is canceled |
| `GET /api/v1/voice/sessions/status` | `GET /api/sessions` (filtered by org) | `{sessions: [{id,name,jid,state,paired}]}` — field is `state`, not `status` as the API table README suggests |
| `POST /api/v1/voice/calls` | `POST /api/sessions/{sid}/calls` | `{phone, duration_ms?, record?}` → `{call: {callId}}`. **`record` is never passed `true`** (§1.2 item 2). **`phone` is the number that WhatsApp registered, not the one in the registration:** WaCalls sets up the destination with `types.NewJID(dígitos, DefaultUserServer)` without consulting anything, and WhatsApp registers a lot of Brazilian cell phones without the ninth digit. Measured at VPS on 2026-09-15: contact `+5531998966398`, `check-exists` of WAHA → `553198966398@c.us`; dialed with the ninth, the offer went out to a non-existent address and expired ringing. The route asks the organization's WAHA (`lib/voice/numero-discavel.ts`) and, without WAHA, without a standing messaging session or just with `@lid`, dials the registration. The response returns the entire line of `voice_calls` (the panel decides "is it mine?" by the owner) |
| `POST /api/v1/voice/calls/:id/webrtc` | `POST .../calls/{id}/webrtc` | `{sdp_offer}` → `{sdp_answer}` — relay puro do SDP |
| `POST /api/v1/voice/calls/:id/accept` | `POST .../calls/{id}/accept` | → `{call: {callId}}` |
| `POST /api/v1/voice/calls/:id/reject` | `POST .../calls/{id}/reject` | → `{status: "ok"}` |
| `DELETE /api/v1/voice/calls/:id` | `DELETE .../calls/{id}` | → 204 |
| `GET /api/v1/voice/calls/history` | `GET .../history` | → `{rows: CallRecord[]}` |

**Upstream error at `POST /api/v1/voice/calls`:** the text goes through `wacallsFriendlyError` and the route responds `502 wacalls_error` — with ONE exception. `500 {"error":"usync devices: ... websocket not connected"}` leaves whatsmeow when the dialing client has no socket. Measured on the VPS on 2026-09-15: from 60 s after the "paired session", EVERY call received this body, for two hours, with the container maintaining an established connection with Meta — the standing socket belonged to the client that paired, and the person dialing was the previous client, disconnected by `/pair` (see the pairing line above); only `docker restart` from WaCalls solved it. This is fixed at the origin, and `503` is left for the actual network outage, which whatsmeow reconnects on its own — **this was not measured**, it is the reading of the code. In this case, the route responds **`503 wacalls_not_connected` + `Retry-After: 3`** — `lib/api/client.ts` repeats 503 (up to 3 attempts, honoring `Retry-After`), and repeating is safe because the error arises before any `<call>` leaves. Rule in `wacallsSemConexao` (`lib/wacalls/client.ts`); measured at `tests/unit/voz-rotas-de-chamada.test.ts`.

**The bridge records the call before the route.** The WaCalls issues `call-status` to the `/api/events` when sending the offer, before responding to the `startCall`, and the worker records the line ~200 ms before the INSERT of the route. At `23505` (`voice_calls_organization_id_wacalls_call_id_key`) the route completes the bridge line — direction, owner, contact, without touching the status — and responds 201; Before, I answered 502 with the phone on the other end ringing.

**`X-Client-Id`** (header or `?clientId=`) is how WaCalls identifies the OPERATOR who owns a call (exclusivity — an attendant only handles one active call at a time, `409 operator already on a call` otherwise). The DeskcommCRM route injects the `user.id` of the authenticated session here — it never lets the frontend choose that value.

`sessionId` from WaCalls never leaks to the frontend without going through org verification — just like `webhook_path_token` from WAHA does not expose `session_name` directly.

### 4.2 Event bridge (worker)

**Contract confirmed in code:** both the QR relay and the worker bridge
authenticate `GET /api/events` with `Authorization: Bearer WACALLS_API_TOKEN`.
The screen opens SSE (`GET /api/v1/voice/events`) BEFORE asking for pairing and,
after `onopen`, send a single `POST /api/v1/voice/sessions/pair` with `{}`.
The relay does not require a session to open: it recognizes the organization's session by
`name` (`nomeDaSessaoDeVoz`, `lib/wacalls/nome-da-sessao.ts`) at `session-list`
that the broker issues upon creation and before each QR — hence the first QR, which
It leaves before the database knows the ID, it doesn't get lost. The name takes the WHOLE uuid of the
organization: with the first 8 characters, two tenants with the same prefix
would receive each other's QR. (The screen had, between 2026-09-14 and this
correction, a step `prepare_only` that only registered the session for the relay to have a
id; the `/pair` that held the dialer came in the next POST, and existed since the
first version — see §4.1.) The relay forwards `qr`, `paired` and, when the QR of the
screen wins (`auth-state` with `state:"logged_out"` of the SAME session), `expired`.

**`call-status` does not contain `direction`.** The envelope leaves the broker with `type,
sessionId, id, owner, status, peer, startedAt, peerName, peerPhotoUrl`
(`internal/app/events/callregistry.go`); just the snapshot `call-list` and the REST API
carry the field. The bridge infers the direction in the INSERT by the owner (`owner` present
= dialed by CRM, absent = received), confirms `inbound` in event `incoming`,
and reapplies the `call-list` snapshot at each reconnection: there the meaning is DECLARED, and
only what is declared rewrites a line that already exists. Known limit: connection made
outside the CRM (the WaCalls web screen) is born without an owner and is read as received until the
snapshot a corrigir.

**The contact is found by the two spellings of the ninth digit** (`phoneLookupVariants`),
and the spelling identical to peer wins. The peer comes as WhatsApp registered
(`553198966398`), the record stores it with the ninth digit (`+5531998966398`).

Service `worker` maintains a per-process SSE connection against `http://wacalls:8080/api/events`. Each event resolves the session and its organization before writing to the database. Events measured in source code (`cmd/server/broker.go`), with `"type"` in the envelope:

| `type` | Payload | What the worker does |
|---|---|---|
| `session-qr` | `{sessionId, qr}` | Ignored by the worker AND by the relay: the same QR comes in `auth-state`, which is what the relay (`app/api/v1/voice/events/route.ts`) reads |
| `auth-state` | `{sessionId, paired, state, qr}` | `paired=true` → writes `channel_sessions.wacalls_paired_at` and `status='WORKING'`. `paired=false` with `state='logged_out'` (device unlinked by cell phone, `Logout`, QR expired) → clears `wacalls_paired_at` and `status='STOPPED'` when paired; without this the screen remained "paired" and pairing again received 409. `paired=false` with `state='qr'` doesn't change anything |
| `call-status` | `{sessionId, id, owner, status, peer, startedAt}` | Upsert in `voice_calls` (`status` passthrough — `starting`/`ringing`/`connected`; `answered_at=now()` in the transition to `connected`) |
| `incoming` | `{sessionId, id, peer, offeredAt}` | Guarantees the line at `voice_calls` as `direction='inbound'` (creates if `call-status` is lost; corrects sense if inference by owner is wrong) — incoming call notification (§5.2) comes from Realtime over line |
| `call-ended` | `{sessionId, id, owner, reason, endedAt}` | Closes the call: `status='ended'`, `end_reason=reason`, `ended_at`, `duration_ms` calculated. If `answered_at` was never set AND the call is `inbound` → line in `agent_inbox_items` (`kind='voice_call_missed'`), same pattern as `message_send_stuck`. A MADE unanswered call is not lost: it becomes activity `voice_call_unanswered` ("Unanswered voice call") on the timeline, without warning |
| `call-list` | `{calls: CallRecord[]}` (`sessionId, callId, owner, direction, peer, startedAt, status`) | Reapplied at each bridge reconnection, record by record (one that fails does not drop the others; unexpectedly becomes a log): it is the only source in the stream with `direction`, and covers the connection that STARTED while the bridge was down. The one that FINISHED in this interval does not come, and its line remains open — known limit |
| `session-list` | session snapshot | Ignored by worker; browser relay uses `name` to recognize the organization session (§4.2 above) |

Across `call-ended`: `emit_event()` → line in `event_log` (future consumers, e.g. minute billing); and resolves lead via `resolveActiveLeadForContact` to insert into `crm_lead_activities` if `routed: true` (see §2.3) — if `routed: false`, only `voice_calls` reflects the state, without kicked activity.

**Trigger Postgres does not come in here** — it is the worker (application process) that listens to SSE and writes, not a database trigger doing HTTP.

---

## 5. Frontend — the 3 mandatory screens

### 5.1 Dialer (start call)

"Call" button in the contact/lead header (Customer 360) and in the conversation header in Inbox (except groups; `components/inbox/ConversationHeader.tsx`, even `DialButton`), visible only when: `organizations.settings.voice_calls.enabled = true` And there is `channel_sessions` with `provider='wacalls'` and paired status for this org. Click → `POST /api/v1/voice/calls` with the contact's phone number → open the ongoing call panel (§5.3) already in `ringing` status.

### 5.2 Incoming call

Listened via Realtime (Supabase Realtime on `voice_calls`, filtered by `organization_id` — the same mechanism that other notifications already use) or via SSE from Next.js itself (`/api/v1/voice/events`, thin wrapper over the worker stream). Toast/global modal (overlays any screen, like a system notification): caller's name/phone number (resolved against `contacts` if it exists), **Answer** / **Decline** buttons. Plays ring tone (respects browser mute).

### 5.3 Call in progress

Fixed panel (not blocking modal — user must be able to navigate the CRM during the call): running duration, contact name, mute/unmute and end buttons. Opens the browser `RTCPeerConnection` against the WaCalls WebRTC endpoint (via signaling proxy from §4.1; direct media as per §3.3). Synchronized status with `voice_calls.status` via Realtime — if the call falls on the WhatsApp side, the panel reflects `ended`/`failed` without waiting for the user to click on anything.

**One audio leg per call, and it is the gesture tab.** WaCalls stores one audio bridge per call: the most recent SDP exchange replaces the previous one and closes the other without error or log (`setBridge`, `internal/app/session/session.go`). Measured in production on 2026-09-15: the audio opened in every user document that received `connected` via Realtime; two tabs exchanged SDP 7 ms apart and no one heard anyone. Current rule (`hooks/voice/useVoiceCallSession.ts`):

- the audio opens **on click** — "Call" right after the call is made, still ringing, and "Answer" after acceptance —, like the official WaCalls (`client/src/hooks/useStartCall.ts`) client. `doWebRTC` only requires that the call exists; the belief that the exchange needed to wait for service was false;
- gesture tab writes `voz:midia` mark to `sessionStorage` (per tab, survives reload). `connected` only reopens the audio in the tab with the brand — in case of reloading in the middle of the call;
- another tab or device from the same user shows "The audio for this call is in another tab" with **Listen here**, which brings the bridge to it;
- each SDP exchange sends a random tab id, recorded in `voice.call_media_attached.metadata.aba`: `count(distinct metadata->>'aba')` per call responds how many tabs opened audio without browser console.

**The panel does not depend on a single delivery.** While there is a connection, the hook checks `GET /api/v1/voice/calls/history` every 10 s, when the tab becomes visible again, when the Realtime channel notifies that it has resubscribed and when the audio connection drops (the end of the call closes the bridge, and is the first news that the browser has). The conference only advances the life cycle, never retreats or resurrects a closed connection. Measured on 2026-09-15: `ended` did not arrive via Realtime and the panel remained 66 s after the cell phone turned off.

**The media warning separates the causes:** "The audio for this call is in another tab" (Listen here), "No audio: the voice channel did not open" (Try again — network, UDP port) and "The audio dropped" (Reconnect — the channel did open). Closing has a repeated click lock, and `DELETE /api/v1/voice/calls/:id` of call already `ended` responds 204 without calling WaCalls or auditing.

Design: apply `hm-design`/`frontend-design` before considering ready — it's not form screen, it's live state UI (reference pattern: macOS/iOS dialer FaceTime, not a generic `<Dialog>` shadcn).

---

## 6. Living System Checklist (`sistema-vivo.md` doctrine)

- **Input**: Call button in Customer 360 and in the conversation header in Inbox (except groups); handy dialer.
- **Outgoing**: `voice_calls` on the lead timeline + `agent_inbox_items` for missed call.
- **Activity/log**: `crm_lead_activities` type `voice_call`; `event_log` via `emit_event`.
- **Port in navigation**: call panel is a global overlay, does not need its own menu item; pairing configuration go to Settings › Channels (group already existing in `lib/navigation/registry.ts`).
- **Anti-death**: if `wacalls` goes down, `worker` loses the SSE connection — needs to reconnect with backoff (same pattern as other consumers) and the dialer should reflect "channel unavailable" instead of stuck on `ringing` forever.
- **Loopback**: missed call → `agent_inbox_items` → someone sees it at Central → calls back. Pairing error → explicit toast on Settings › Channels screen, not silent.

---

## 7. Out of scope of this version

- Call recording (§1.2 item 2).
- Bulk dialing/voice campaign.
- IVR / voice menu.
- Multiple concurrent calls per attendant (WaCalls supports `-max-calls-per-session`, but this version's UI assumes 1 active call at a time in the browser).
- TURN own relay (as option 2 of §3.3, not implemented at this stage).
