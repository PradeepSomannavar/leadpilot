# Design — Inbox Multimodal + Sales Agent (epic in 6 waves)

**Data:** 2026-07-21
**Status:** Approved (master design). Each wave generates its own implementation plan.
**Scope:** Inbox Upgrade + AI Agent: end-to-end multimodal media, WhatsApp style composer, agent message split and seller toolkit.

---

## Context (current state of the code)

- **Intake** (`lib/waha/ingest.ts:229`): records only `media_url` hosted by WAHA. Never download the binary or upload it to Supabase Storage. The columns `media_storage_path` and `media_size_bytes` of `messages` exist but are never populated.
- **Sending** (`app/api/v1/messages/_handler.ts:245`): the Zod schema already accepts `media_url`/`media_mime`, but the handler discards the media and only sends text. `WahaClient` (`lib/waha/client.ts`) only has `sendMessage` → `/api/sendText`.
- **UI** (`components/inbox/MessageBubble.tsx`): media becomes `MediaPlaceholder` (icon + label). `Composer.tsx` is just text; attachment button is disabled; no emoji, no audio recording.
- **Agent** (agent-engine/"Vendaval", active in production via `workers/agent-worker/main.ts`): media arrives at the model as the literal `[image]`/`[audio]` (`lib/agent-engine/edge/crm/get-lead-context.ts:184`). Multi-bubble is already physically possible (multiple `send_message` tool calls per turn, each one going through anti-ban pacing).
- **Channel abstraction**: `lib/agent-engine/channel-adapter.ts` was already designed to exchange WAHA for Meta Cloud API without touching the agent runtime. Covers only the agent side; the inbox REST path calls WAHA directly.

## Recorded decisions

1. **Pluggable transcription, API as default.** Interface `TranscriptionProvider`; default = speech-to-text API (Whisper/Groq, BYOK like other providers); `mlx-whisper` as optional backend for self-host on Apple Silicon (MLX does not run on production Linux VPS).
2. **Video behind flag by agent, off by default** (most expensive way: ffmpeg + frames + transcription).
3. **Execution: waves 0→5 in sequence**, each with its own spec/plan, without reprioritization in between.

---

## Wave 0 — Foundation: normalized and persisted media

The single point of adaptation for the future Meta official API is the provider normalizer:

```
WAHA webhook ──┐
               ├─→ MediaSource do provider ─→ MediaObject canônico ─→ Storage + messages
Meta webhook ──┘      (futuro)
```

- **Interface `MediaSource`** on `lib/messaging/media/`: `fetchMedia(ref) → { buffer, mime, filename? }`. Impl. WAHA low of `mediaUrl`; impl. Meta (future) download via `media_id` + Graph API. The rest of the system only knows the normalized `MediaObject` (`storage_path`, `mime`, `kind`, `size`, `filename`).
- **Asynchronous flow**: ingestion remains light (writes `media_url` like today) and outputs `media.persist_requested` at `event_log`. Worker consumes, downloads the binary, goes up to the private bucket `whatsapp-media` in `{org_id}/{conversation_id}/{message_id}.{ext}`, fills in `media_storage_path` + `media_size_bytes`. Status at `metadata.media_status` (`pending` → `stored` | `failed`) with retry.
- **Frontend access**: `GET /api/v1/messages/{id}/media` validates auth/org and returns signed URL (TTL 1h). Fallback: if the binary is not yet in Storage, proxy/fallback to the WAHA URL. The UI never consumes WAHA's URL directly.
- Migrations: repo doctrine (versioned file + idempotent appendix in `baseline.sql` + line in MANIFEST).

## Wave 1 — Actual UI rendering

`MessageBubble` gets `MediaRenderer` by type, replacing the placeholder:

- **Image**: thumbnail in the bubble + lightbox on click.
- **Video**: `<video controls>` with poster.
- **Audio/PTT**: WhatsApp style player — play/pause, progress, speed 1x/1.5x/2x.
- **Figurinha**: inline ~128px, sem bolha.
- **Document**: card with name, size, download button.

Signed URLs obtained from the Wave 0 endpoint, cached via React Query with staleTime less than the TTL. Read only — no backend changes beyond Wave 0.

## Onda 2 — Composer estilo WhatsApp

- **Button "+"**: attachment menu (photo/video, document). Upload → own endpoint → Storage → sending references `storage_path`. Preview with caption before sending.
- **Audio recording**: `MediaRecorder` (opus), UX WhatsApp — record with timer, cancel, send as PTT.
- **Emoji picker**: lazy-loaded library (loads only when opened), with search, categories and recents.
- **Backend**: `WahaClient` wins `sendImage`/`sendVideo`/`sendFile`/`sendVoice`; `sendMessageHandler` stop discarding media. Outbound payload goes through the standard format (same seam that will serve Meta).
- Existing rules preserved: media goes to Storage first and WAHA receives URL (never base64 inline).

## Wave 3 — Multimodal agent

**Central requirement: MODEL-AGNOSTIC.** The agent must work with Claude, OpenAI and Gemini — and be universal, so that any new model plugged into the system works without new code. The architecture has TWO layers:

1. **Universal layer (works with ANY model, present or future) — textual derivative.** A derivation worker runs after media persistence and writes `media_derived_text` to the line of `messages`. Audio→transcription, PDF/document→extracted text, image→visual description, video→track transcription + frame description. As the derivative is **pure text**, it enters the agent's context (history + turn) and ANY model reads it — it is the guarantee of universality. `get-lead-context.ts` exchanges `[image]`/`[audio]` for the derivative.

2. **Enhancement layer (per-model, capability-gated) — native part.** For the CURRENT turn media, if the configured model is known to support the modality natively, also attach the native AI SDK content part (`{type:'image', image}` / `{type:'file', data, mediaType}`) for maximum fidelity. The `run-model-call.ts` seam already passes raw `ModelMessage[]` and the AI SDK v7 normalizes the parts to Claude/OpenAI/Gemini — single injection point: `inbound-turn.ts` (where `openingMessages` is born). Unknown model → without native part, the derivative already covers (never breaks).

**Universality parts:**
- **Provider registry** (`lib/agent-engine/edge/llm/providers.ts`): register `openai` and `google` next to `anthropic` (one line each; deps `@ai-sdk/{openai,google}` already installed). BYOK (`ai_provider_credentials`) already accepts all three at check.
- **Capability registry** (new, declarative): map by provider/template prefix → `{ image, pdf }`. Conservative default (unknown model = derived only). Extend = one line; never breaks by construction.
- **`TranscriptionProvider` pluggable** (decision 1): default = speech-to-text API via BYOK credential (OpenAI Whisper / Groq); `mlx-whisper` optional on Apple Silicon. The derivative is text → feeds any chat template.
- **Derivation uses the same BYOK** (`resolveOrgLlmConfig`) resolution and capability map to choose a tenant view model — end-to-end model-agnostic.

| Type | Universal layer (derived) | Native enhancement (if capable) |
|---|---|---|
| Image | Description by view (tenant model) | `{type:'image'}` on shift |
| PDF | Extracted text | `{type:'file'}` on shift |
| Audio/PTT | Transcript (`TranscriptionProvider`) | — (no provider accepts native audio in chat today; derivative is the way) |
| Video | Flag by agent, off default (decision 2): ffmpeg → audio track (transcription) + N frames (description) → derived | — |

Derived run × turn: wait with short timeout; if it bursts, the turn continues with whatever is available (placeholder/partial) and the complete derivative enters the next turn. Per-agent flag `multimodal_input` (native on/off) and `video_frames_enabled` on `ai_agent_versions`.

## Wave 4 — Configurable message split

- Config em `ai_agent_versions`: `split_messages: boolean` (+ estilo/tamanho alvo).
- Shift consumption: prompt instruction to respond via multiple short `send_message` calls. Existing anti-ban pacing already spaces each send with human jitter.
- Deterministic fallback: text over N characters is broken by paragraph/sentence in the tool handler before delivery; each part passes individually through `before_send`.
- Zero new infrastructure.

## Wave 5 — Seller Toolkit

- **Script templates**: table `message_templates` (RLS per org; `owner_user_id` populated = personal, `null` = shared from org) with title, body, shortcut and variables (`{{nome}}`, `{{primeiro_nome}}`). In conversation: `/` in composer opens instant search; Full CRUD in settings.
- **Response drafted by AI**: draft appears in composer, human edits/approves before sending.
- **Internal notes**: notes in the conversation visible only to the team.
- **Reminder/snooze**: "warn if lead doesn't respond in X hours."
- Backlog (outside this epic): scheduled messages, polls, GIFs in picker.

---

## Transversal (Definition of Done por onda)

- `typecheck`/`lint`/green tests; RLS tested on every new table; audit log on mutations; Zod on all external input.
- **Mandatory visible test**: real test with Playwright in a real account at each step. Forbidden to report "it worked" without observed evidence (screenshot/output). The criterion is "it worked WELL" — a bad experience identified is a bug and is corrected before reporting. Front measurements by tool (getBoundingClientRect/getComputedStyle), not by eye.
- **Handoff epic doc** (`HANDOFF-inbox-multimodal.md` at the root): read at the beginning of every session, fed + committed with each advancement, test, bug and correction.
- Market references (WhatsApp Web, Intercom, etc.) as a UX anchor when there is doubt about behavior.
- Every schema change: versioned migration + appendix in `baseline.sql` + MANIFEST.
- No HTTP in trigger Postgres — side effects always via `event_log` + worker.
