# Voice in CRM — ElevenLabs to listen and speak

**Date:** 2026-10-29
**Status:** Running — see "Progress" below
**Approved scope:** the agent RESPONDS in audio (TTS) and LISTENS to the customer's audio (STT/Scribe).
**Out of scope:** real-time phone call (Conversational AI) — requires telephony
(SIP/Twilio) and a live audio path that does not exist in the product. Separate project.

---

## 0. What already exists (and should not be rebuilt)

The integration is smaller than it seems, because three plug-ins are already ready:

| Fit | Where | What gives for free |
|---|---|---|
| Pluggable transcription interface | `lib/messaging/media/transcription.ts:7` | `TranscriptionProvider` has just one method. A new provider is a file, not a refactoring. |
| Audio Output Path | `app/api/v1/messages/_handler.ts:750` → `lib/channels/adapters/waha.ts:220` → `lib/waha/media-send.ts:31` | Message with `type='audio'` + `media_storage_path` already becomes a signed URL for 600s and comes out as `sendVoice` with `convert: true`. **ElevenLabs's MP3 will do** — WhatsApp's OGG/OPUS requirement is resolved by WAHA, not us. |
| Provider as open vocabulary in the database | migration `0127` + baseline appendix (`supabase/baseline.sql:11106`) | `ai_provider_credentials.provider = 'elevenlabs'` enters **without new migration**. The CHECK that was stuck at `anthropic\|openai\|google` has already been dropped in both paths (new database and updated clone). |

And a fourth, which decides the design of Front A: `ai_purpose_bindings`
(`supabase/baseline.sql:11025`) already saves `purpose + provider + credential_id + model_id + base_url`
by organization, and `workers/media-derive-worker.ts` already knows how to read it (`lerBindingDoPonto`). The choice
"who hears the audio" doesn't need a table or a new mechanism — it needs a line there.

---

## 1. Decision 1 — where the ElevenLabs key is registered

**The problem.** `app/api/v1/ai/credentials/route.ts:36` validates with `z.enum(IDS_DE_PROVEDOR)`,
derived from `lib/ai/points/provedores.ts`. That list is matched to the execution registry by
`tests/unit/provedores-x-registry.test.ts`, which reproves in both senses — and the sense that
catch is the first: *"the screen would offer a provider that every call would refuse with
`llm_provider_unknown`"*. ElevenLabs does not perform conversation shifts. He **cannot** enter
on that list.

**Options considered:**

- **(a) Put `elevenlabs` in `PROVEDORES` + an entry in the chat registry.** Rejected: would be
  an entry that lies. The second assert of that test exists exactly to prevent "provider
  that the system knows how to use and no one can choose"; the first, to prevent the reverse.
  Satisfying both with a fake chat ElevenLabs is deactivating the guarantee, not fulfilling it.
- **(b) SERVICE vocabulary, sister to chat.** → **chosen.**
- **(c) Own `voice_provider_credentials` table.** Rejected by DIRC (`CLAUDE.md:133`):
  would duplicate AES-256-GCM (`lib/crypto/aes_gcm`), RLS, the audit trigger
  (`trg_ai_provider_credentials_audit`) and the view `ai_provider_credentials_safe`. Four copies of
  sensitive thing to avoid a new list.

**The drawing of (b):**

1. New `lib/ai/points/provedores-de-servico.ts` — same form as `ProvedorSuportado`, same
   `as const satisfies` (the comment at `provedores.ts:107` explains why the type annotation
   would void the warranty). First entry: `elevenlabs`, with `ondePegarAChave`,
   `prefixoDaChave: "sk_…"` and `quandoUsar` written for those who don't follow the market.
2. New `tests/unit/provedores-de-servico-x-registry.test.ts` — chat test mirror, getting married
   the list with the voice services registry. Without it, the guarantee just changes location; the header of
   existing test already says that *"guarantee transferred without custody is a lost guarantee"*.
3. `app/api/v1/ai/credentials/route.ts:36` — `z.enum([...IDS_DE_PROVEDOR, ...IDS_DE_SERVICO])`.
   Same change in `app/actions/onboarding/chaveDaIa.ts:44` **if** the voice enters onboarding
   (I recommend that you do not enter — see §5).
4. `app/app/ai/credentials/_components/AddCredentialDialog.tsx` — second group in select
   ("Voice Services"), not a loose item in the middle of conversation models.
5. `lib/ai/provider-validators.ts` — `validateElevenLabsKey`: `GET https://api.elevenlabs.io/v1/voices`
   with header `xi-api-key`, timeout 5s, no retry, 401/403 → `auth_failed_401`. Return the **voices**
   in the `models` field — reuse `models_available` without a new column, and that's what the screen needs to list
   for the operator to choose the voice.

**Two places that DO NOT change, and it is a decision, not an oblivion:**

- `lib/ai/agents/validation.ts:21` (`PROVIDERS = IDS_DE_PROVEDOR`) — the version provider
published by the agent is **conversation**. ElevenLabs that would be an unresponsive agent.
- `lib/installation/ambiente.ts:70` and `lib/installation/prova-de-credito.test.ts` — iterate
`IDS_DE_PROVEDOR` to require proof of credit at the installer. Voice is post-install opt-in; require
voice key to install CRM would be charging for something that most won't care about.

---

## 2. Decision 2 — "fixed point" needs to become "point with options"

`lib/ai/points/registro.ts:400` declares `transcricao_de_audio` as `fixo`, with
`usa: { provider: "openai", modelId: "whisper-1" }`. The comment above tells why `usa`
existe: without it the screen announced `claude-sonnet-5` at that point, contradicting the text itself when
side. `fixo` today means two things at the same time: *"not a conversation model"* and
*"there is nothing to choose"*.

With ElevenLabs, the second is no longer true: there are now **two transcription services**,
and the operator needs to be able to choose — without the screen offering a chat model there again.

**Change:** `fixo` gets `opcoes?: readonly { provider: string; modelId: string; rotulo: string }[]`.
Away = stuck like today. Present = the screen shows a short select between services, and the choice
writes to `ai_purpose_bindings` (`purpose='transcricao_de_audio'`). No new mechanisms: the
`lerBindingDoPonto` of the worker already reads that table, and the `base_url` of the line covers whoever points to
own compatible service.

This applies to the two front points — transcription and synthesis.

---

## 3. Frente A — Ouvir (ElevenLabs Scribe)

The smaller of the two. No migration.

1. **`lib/messaging/media/transcription-elevenlabs.ts` (new).** Implements
`TranscriptionProvider`. **Not OpenAI-compatible** — hence new file and not `baseUrl`
   diferente no `apiTranscriptionProvider`: `POST https://api.elevenlabs.io/v1/speech-to-text`,
header `xi-api-key` (not `Authorization: Bearer`), multipart with `file` + `model_id=scribe_v1`,
reply `{ text }`. The `extFor(mime)` of `transcription.ts:22` is reusable and must be exported in
instead of copied.
2. **`workers/media-derive-worker.ts`** — the `let openaiKey` block (the resolution that is today
hardcoded in OpenAI, with the comment about the 401 measured on this VPS) starts to consult the binding
from `transcricao_de_audio` before falling into the OpenAI pattern. A branch, in the standard that the binding of
vision already uses it just above — including `catch` that warns and falls into the pattern instead of dropping the
entire derivation.
3. **The Central's warning needs to become provider-aware.** Today
`avisarMidiaNaoLida(orgId, "áudio", "falta uma chave da OpenAI para transcrever")` is fixed text.
In an org that chose ElevenLabs, this warning tells the operator to look for the wrong key — which is the
same class of defect that the file's own comment describes ("send him to hunt for a
problem that doesn't exist").
4. **Video comes free.** `lib/messaging/media/video-derive.ts:60` uses the same `transcriber`.

**Expected gain:** better accuracy in Portuguese and diarization (who said what) in audio of more
of a person. Diarization is new information in the derivative — it is worth deciding whether it enters the text or is
discarded; I suggest discarding in MVP, because the derivative feeds labeled prompt and speaker inflates
token without the agent having anything to do with it.

---

## 4. Front B — Talk (TTS)

Here are the decisions that separate the good feature from the embarrassing one.

### 4.1 The point and the module

- New point in `lib/ai/points/registro.ts`: `id: "sintese_de_voz"`, `rotulo: "Falar com o
  cliente em áudio"`, `papel: "atender"`, `fixo` with `opcoes`,
`emissor: "lib/ai/voice/sintetizar.ts"`, `sintomaDeFalha` written as a result of business.
**Saved by `tests/unit/pontos-de-ia-completude.test.ts`**, which scans the AST looking for
literal `purpose:` properties — so the sender needs to pass `purpose: "sintese_de_voz"`
for real, and the point enters **in the same commit** as the call.
- New `lib/ai/voice/sintetizar.ts`: `POST /v1/text-to-speech/{voice_id}` → MP3 Buffer.
- Per-org config in `organizations.settings->'voz'` (`voice_id`, `model_id`, `stability`,
`similarity_boost`), read with each call — same pattern as `settings->'llm'` described in
`lib/agent-engine/edge/llm/credentials.ts:17`: changing voice is UPDATE, without restart or deploy.
No migration: it is jsonb that already exists.

### 4.2 Decision 3 — when the agent speaks instead of writing

- (a) **Always audio.** Rejected: kills the history search, forces the seller to listen to the conversation
to take over the service, and irritates the customer who is in a meeting.
- (b) **Mirror the client** — tells whether the last message received was audio. The data already exists
  (`messages.type='audio'`). Zero config.
- (c) **The model decides by tool.** Rejected in MVP: gives the model a decision that spends money.
- (d) **Operator rule, per published version of the agent.** → **chosen**, with (b) as default.

Columns in `ai_agent_versions`: `voz_enabled boolean not null default false` and
`voz_quando text` (`'nunca' | 'espelhar' | 'sempre'`, default `'espelhar'`). The precedent is
`video_frames_enabled` (migration 0058), already used in `workers/media-derive-worker.ts` to
exactly this: feature that costs money is born offline and by published version.

CHECK this column **it's safe here** and you will enter, against the general rule of open vocabulary
(`CLAUDE.md:139`): the column is new, so no clone can have a line that violates it, and `update.sh`
without `ON_ERROR_STOP` there is no way to break it. The reason is written in the migration header,
as doctrine requires.

### 4.3 The spoken text is not the sent text

The agent's response has emoji, markdown, link and price. Read out loud, this is rubbish:
"asterisk asterisk promotion", "agá tê tê colon slash slash".

New `lib/ai/voice/texto-falavel.ts`, pure and testable: remove emoji and tagging, swap
`R$ 1.234,56` for "one thousand two hundred and thirty-four reais and fifty-six cents", take URL
(audio does not have a clickable link — the link is in the text message), and applies a **ceiling
characters** (cost is per character, and no one listens to a three-minute voice note).

### 4.4 The conversation cannot be without text

If the agent sends only audio, the thread loses the `body` — and with it the search, the export LGPD, the
follow-up classifier and every downstream point that reads text. They go blind without any error.

**Drawing:** the outbound line is `type='audio'` with `media_storage_path`, **and** carries the text
spoken in `media_derived_text`, filled in in the insert. The thread remains readable, the search continues
finding, and nothing downstream needs to know that it was born as a voice. *To be checked on
implementation:* today `media_derived_text` is only written by the inbound worker; fill in
outbound is a new use of the same column, not a new column.

### 4.5 Idempotence — crash cannot pay twice

`send_ledger` gives intent exactly-once and delivers at-least-once
(`lib/agent-engine/edge/crm/send-message.ts:19`). If the synthesis runs **before** the ledger, a crash
between synthesis and sending, re-synthesize in retry and pay again.

**Rule:** synthesize and upload to Storage **within** the `requested` state, recording the
`media_storage_path` in the ledger; the retry that finds the path **reuses the file** and never recalls the
ElevenLabs. Dedicated test — this is the type of hole that only appears on the invoice.

### 4.6 The spending cap has no voice today — and that is the original defect of the repo

`ai_budgets` is in cents and the gate adds up to `llm_calls.cost_cents`.
`lib/agent-engine/edge/llm/pricing.ts:15` only knows prefixes `claude-*` and returns `null` for
unknown — and `null` **does not consume ceiling** (it is written in the file header). In other words: if the
voice comes in without a price, it spends **outside the ceiling**, and the budget screen continues saying that the
organization is protected.

This is verbatim the defect that `credentials.ts:11`'s header calls *"defect of
origin"* — the screen editing one place and enforcement reading another. Repeat it in a new feature, with
the diagnosis already written in the repo is not an option.

**Then:** `pricing.ts` gets a price path **per character** (USD per 1k chars) and the call
is registered to `llm_calls` with `cost_cents` filled in. One more test:
`tests/unit/voz-nao-gasta-fora-do-teto.test.ts`.

### 4.7 Platform key: declare in BOTH envs

`ELEVENLABS_API_KEY` enters `.env.example` as a platform fallback (mirror of
`openaiApiKey` in `LlmEdgeConfig`). **E needs to be declared in `lib/env.ts` and in
`lib/agent-engine/env.ts`** — `loadEnv` from the worker *removes* what its schema does not declare, and the
header from `credentials.ts:60` records that this exact forgetfulness made the key "work in the app
and disappear in the worker", which is where the AI spends. `lib/agent-engine/env.ts:26-42` has the three precedents,
each one with the comment of the bug that caused it.

### 4.8 Voice cloning: outside of MVP

Only ElevenLabs catalog voices. Cloning a salesperson's voice requires written consent from the salesperson and
creates a biometric asset within the CRM — product and LGPD decision, not implementation, and not
go for a ride on this front.

---

## Progress (updated 2026-10-29)

| Phase | Status | Where |
|---|---|---|
| 1 — service vocabulary + credential + validator | ✅ done | commit `396778807`→`31d1a5f28`, branch `feature/voz-elevenlabs-fase1` |
| 2 — `fixo.opcoes` (menu engine) | ✅ done | commit `d684a1f9f`, along with 3 |
| 3 — Scribe plugged into the worker | ✅ done | commit `d684a1f9f` |
| 4 — price per character (`custoDeVozCents`) | ✅ done (without migration) | commit `d58e399d0` |
| 5 — `texto-falavel.ts` + `sintetizar.ts` | ✅ done, **deliberately ORPHANED** | commit `d58e399d0` |
| 6a — `sendTurnMessage` learns to send a voice (idempotent, at a cost) | ✅ done | commit `ccf267718`, migration 9051 (born 0252; renumbered in the main merge of 2026-10-30) |
| 6b — the AGENT decides to speak (`inbound-turn.ts` + `ai_agent_versions`) | ✅ done | migration 9052 (born 0253), see "what was built" below |
| 7 — configuration screen (turn on voice, choose voice_id, listen to preview) | ✅ done | see "Phase 7" below |

**Why is Phase 5 "orphaned" on purpose.** `sintetizarVoz()` and `custoDeVozCents()` are real,
tested and callable — but **nothing in the agent runtime calls them yet**, and the point `sintese_de_voz`
**not registered** to `lib/ai/points/registro.ts`. Register the point or record cost in
`llm_calls` without a production caller would be the defect that
`tests/unit/pontos-de-ia-completude.test.ts` exists to pick up (point/spend than no route, cron
or tool triggers). Phase 6 is the real caller's caller — and it's also the riskiest phase left:
new migration, and the change enters right in the middle of the SEND path (`sendTurnMessage` →
`sendMessageHandler` → WAHA), who today only knows how to send `type: 'text'`/`'template'` on the
agent — never media. Evaluated in this session and **deliberately left for a round of its own**,
rather than hastily spliced into the same commit as Phases 4/5.

**Finding from this session — why Phase 6 became TWO phases, and the second is much bigger than it seemed.**

Investigado: `app/api/v1/messages/_handler.ts` **already accepted** `type: 'audio'` + `media_storage_path`
no actor gate (`sendMessageHandler` uses `input: SendMessageInput`, the SAME type as the route
REST; the media branch only looks at `input.media_storage_path`, never `ctx.actor.type`) — so the item
2 of the old list ("the handler needs to accept audio from the agent") was **wrong due to too much
pessimism**: there is no need for any change there. What is actually missing is divided into two worlds.
separate, with VERY different risks:

**6a — "`sendTurnMessage` knows how to speak" (isolable plumbing, same risk as in Phases 4/5):**
1. Migration: `send_ledger` gets `media_storage_path text` — that's WHERE idempotence lives (item 3
   below), and is the only piece of schema this sub-phase needs.
2. `SendMessageInput` (`lib/agent-engine/edge/crm/send-message.ts`'s interface, not the Zod of
   route) gains an optional field `voz` (spoken text + voiceId + credential already resolved). Absent
   = current behavior, byte by byte.
3. Idempotence (plan §4.5): resolved by an `INSERT ... ON CONFLICT (job_id, seq) DO UPDATE SET
   media_storage_path = coalesce(...)` BEFORE calling `sendWithLedger` — the same identity
   `(job_id,seq)` that the ledger already uses, without needing to change `sendWithLedger` (proven function,
   used by EVERY texter today; the plan is not to touch her, just call her later). Need to expose
   `bodyHash()` of `send-ledger.ts` (today an internal one-liner) for the pre-step to calculate the SAME
   hash and not collide with the `create()` that `sendWithLedger` will still call later.
4. `ctx: HandlerCtx` wins `aiVoiceDerivedText?: string | null` (same pattern
   `serviceBoundary`/`serviceOrigin`: internal, never coming from the request body) — that's what
   fill in `media_derived_text` in the line insert (plan §4.4), without opening a public field that
   any API caller could use it to invent text that doesn't match the audio.
5. The Storage path follows `isMediaPathOwnedBy` (`lib/messaging/media/upload-validation.ts`):
   `${organizationId}/${conversationId}/...` — upload outside this prefix is refused with
   `invalid_media_path`, so the uploader needs to set up the path like that on purpose.
6. **ONLY here** the point `sintese_de_voz` goes into `registro.ts` — because only here is there a `emissor`
   for real (`sendTurnMessage` himself, called all the time in production).

**6b — "the agent DECIDES to speak" — bigger than the original plan estimated:**

The actual string, measured in this session by reading `lib/agent-engine/agent/inbound-turn.ts` (4175 lines, the
largest and densest engine file): the tool `send_message.execute` has the `body` of the model and
`agentConfig` (where `voz_enabled`/`voz_quando` would live) in scope — but the submission does not go directly to
`sendTurnMessage`. It passes through `sendInBubbles` (`lib/agent-engine/agent/split-message.ts`), which
BREAK the text into bubbles and call `liveChannel().send(...)` **once per bubble**. Voice doesn't bubble —
a voice note is ONE message, not three. So the "talk" decision needs to DEVIDE from
`sendInBubbles` integer when active, don't just add a field to it. Summary of what's missing:

1. Migration: `ai_agent_versions.voz_enabled boolean not null default false` +
   `voz_quando text not null default 'espelhar' check (...)` — precedente: `video_frames_enabled`
(migration 0058). Plus the voice config itself (`voice_id`, etc.) — probably
`organizations.settings->'voz'`, same pattern as `settings->'llm'`.
2. Dentro de `send_message.execute` (inbound-turn.ts): ler `agentConfig.vozEnabled` +
`agentConfig.vozQuando`, decide to "mirror" by checking whether the LAST INBOUND message of the turn is
`type:'audio'` (the data already exists, just needs to be read), and resolve the ElevenLabs credential of the org
(same function `resolveOrgLlmConfig(..., {provider:'elevenlabs'})` as the transcription worker already
uses) — WITHOUT credential, falls into normal text with warning, never locks the shift.
3. When the decision is to "talk": skip `sendInBubbles`, call `textoFalavel(finalBody)` and invoke
`liveChannel().send({ ..., voz: {...} })` (the 6th new field) ONCE with the entire text.
4. `liveChannel()` is an interface/abstraction (closures injected via `deps`), not a direct call
— then the parameter type of `.send()` must accept `voz` at ALL points that the
implement (production and test stunt doubles), not just in production.
5. PREVIEW MODE (`agent_preview`) and `send_template` are left out — voice is a real response to
client, do not test or template approved by Meta.

**What was actually built in 6b** (after the mapping above was confirmed by reading
direct from the code, and with explicit confirmation from the user before editing the shift engine):

- Migration 9052 (born 0253): `ai_agent_versions.voz_enabled`/`voz_quando`, with the immutability trigger
published version (`fn_ai_agent_version_content_immutable`, extended by migrations 0125/0181)
taught to know the two columns — otherwise they would be editable in a version already published without
become a new draft, reopening the hole that 0125/0181 closed for their columns.
- `lib/agent-engine/agent/voz-do-turno.ts` (`resolverVozDoTurno`): the "talk" decision, resolved
ONCE per shift — never-talks/talks-if-client-sent-audio/always-talks, reading
  `organizations.settings.voz.voice_id` e resolvendo a credencial ElevenLabs via
`resolveOrgLlmConfig`. ALWAYS fails for text (missing credential, `voice_id` not configured,
network error) — never locks the shift.
- `inbound-turn.ts`: `send_message.execute` bypasses all of `sendInBubbles` when
`vozParaEsteTurno` is present — a voice note is a physical message, never bubbles. Mode
preview (`!preview`) is left out.
- `sintese_de_voz` **entered `registro.ts`** — only now, because only now is there a `emissor` of
real production. Cost recorded in `llm_calls` (`registrarCustoDeVoz`), only when the
synthesis actually happened now (not in a retry that reused the path).
- **Late find, fixed before commit:** `baseline.sql`'s appendage grows by
addition, and pasting migration 0253 (which recreates a function) at the END of the file would place it AFTER
from the "SCAN anon" block (migration 0116) — which only cures `anon` in EXECUTE for functions that already
exist at the moment she runs. `tests/unit/varredura-anon-e-o-ultimo-bloco.test.ts` got it
this before any commit; the appendix of 0252/0253 has been moved to BEFORE the scan.

**Code review findings, fixed before Phase 7** (see `.changes/` — pending — and the
commit `fix(ai-voz)`): `uploadDeVoz` used `upsert:false`, forever blocking the retry of a commit
which synthesized but failed to transport (deterministic path collided with the old one). error
synthesis that is not a terminal outcome of the ledger would drop the ENTIRE SHIFT instead of dropping to
text. `registrarCustoDeVoz` did not record `job_id`, blinding the cost per execution rollup.

**Phase 7 — the screen, done:**

1. Agent Editor (`AgentForm.tsx`): `voz_enabled` + `voz_quando` next to "Agent Style"
   response" (same pattern as `split_messages`) — it's BY VERSION, because that's where `video_frames_
   enabled` also lives. The column list for `ai_agent_versions` is copied into SIX files
   (`tests/unit/agent-version-columns-drift.test.ts` exists because of this — found by this
   teste: two copies were missing, `app/app/ai/agents/[id]/page.tsx` and `lib/ai/agents/duplicate.ts`,
   which my first grep didn't reach because it only looked for `app/` with `--include=*.ts`, losing
   `.tsx` and `lib/`).
2. `app/api/v1/ai/voz/route.ts` (new) — GET returns the current voice of the organization +
   `vozesDisponiveis` (read from `models_available` of ElevenLabs credential — they are `voice_id`, not
   names; it's the preview button that tells you which voice each one is) + whether there is a validated credential. PATCH
   writes to `organizations.settings.voz` with the SAME merge-never-overwrite as the sibling PATCH
   (`settings.llm`). `voice_id`/`model_id` are from the ORGANIZATION (resource hired once), not from the
   version — so its own route, outside the agent editor.
3. `app/api/v1/ai/voz/preview/route.ts` (new) — synthesizes a short phrase with the chosen voice and
   returns inline audio in base64 (never Storage, never `llm_calls` — preview is disposable, no
   it's real message). The screen taps a hidden `<audio>`.
4. `CartaoDeVoz` in the Providers panel — sibling `CartaoDoPadrao`, with the voice selector,
   "Listen preview" and "Save voice".

**What was left out, on purpose:** choose `model_id` (Turbo/Flash) in the UI — `custoDeVozCents`
still charges a flat fee, so exposing the choice without adjusting the price would repeat the #4 finding of
review (charge ~2x wrong). Fragment at `.changes/` for release — found #8 from review,
not yet written. The other 4 findings (pacing/typing absent in voice, exception for state
routine of the ledger, duplication in the transcription worker and in the panel, double trip to the ledger for
shipping) also remain open.

**Merge from `main` (2026-10-30), before PR.** The branch was more than a thousand commits away from `main`;
30 conflicting files. What changed the design, and why:

1. **Transcription: the Whisper/Scribe menu became step 0 on the ladder.** `main` changed the point
   fixed `transcricao_de_audio` by a LADDER (`lib/messaging/media/escada-de-transcricao.ts`,
   #2171/#2190) which decides who listens to each audio — installation service → key OpenAI →
   OpenRouter → model conversation with `audio` → nothing with a reason. Set "Whisper" as default
   I would erase those steps. The menu (`fixo.opcoes`) was left with "Automatic" (the entire ladder; the pair
   `openai/whisper-1` is just the recorded label, because there is no way to delete a binding from the screen) and
   "ElevenLabs (Scribe)", which becomes step 0 (`elevenlabsEscolhido`, origin
   `elevenlabs_escolhido`). With no usable ElevenLabs key, step 0 disappears and the ladder continues —
   never mute audio due to an impossible choice. Panel and worker pass the SAME step.
2. **Voice sending: within `enviarComFotos`, instead of `sendInBubbles`.** `main` passed the
   sending the shift via configurable prospecting output → product photos → bubbles, and moved the
"typing..." and the human pause for `esperaForaDoLock` (#654), which runs before ANY submission.
   The voice enters `enviarTexto`: it inherits output footer, shift ceiling and "typing..." — this
   closes review finding "missing pacing/typing in voice". Photo with caption follows photo.
3. **`corpoDoEnvio`** (extracted from `main`) gained the resolved voice parameter; and the derived text
   (`aiVoiceDerivedText`) only goes when the voice actually came out — synthesis failure that drops to text
   no longer writes `media_derived_text` in a text message.
4. **`send-ledger`:** the extraction `resolverChaveDoLedger` (branch) + the `main` rule of only searching
   the existing message on retry (`replay`) — `row` not null is exactly this case.
5. **Migrations renumbered: 0252→9051, 0253→9052.** `main` already had 0252/0253 with another
   content. Description now on `-- manifest:` from `.sql` himself (MANIFEST.md became history).
   The 9052 recreates `fn_ai_agent_version_content_immutable` from the last definition in effect
   (0616: `handoff_legal_enabled`, `proposal_ai_draft_enabled`, `inbound_debounce_ms`,
   `search_path = ''`) plus the two voice speakers; the baseline appendix is before the SCAN.
6. **Credentials:** `main` created `PROVEDORES_COM_CHAVE` (chat + Jev). The service list
   (ElevenLabs) remains separate — `provedores-de-decisao-catraca` demands that it be just the
   two — and the screens use union.

---

## 5. Execution order

| Phase | Delivery | Migration? |
|---|---|---|
| **1** | Service vocabulary + validator + credentials screen + pairing test (§1) | no |
| **2** | `fixo.opcoes` + the choose service point screen (§2) | no |
| **3** | **Full A-front** — Scribe plugged, provider-aware warning (§3) | no |
| **4** | Price per character in `pricing.ts` + log in `llm_calls` (§4.6) | no |
| **5** | `texto-falavel.ts` + `sintetizar.ts` + point `sintese_de_voz` (§4.1, §4.3) | no |
| **6** | Columns `voz_enabled`/`voz_quando` + rule for when to speak + idempotent sending (§4.2, §4.5) — **done**, see "Progress" | **yes** |
| **7** | Screen: turn on the voice in the agent version, choose voice, listen to preview — **this is all missing** | no |

Phase 1→3 delivers value alone (listen better) and can go to production before any production line
TTS. **Phase 4 comes before 5 on purpose:** measure the expense before enabling the expense.

Onboarding (`app/onboarding/setup-ai/_form.tsx`) **doesn't** change: voice is a post-installation configuration.

---

## 6. Gates (Definition of Done — `CLAUDE.md:481`)

- `pnpm gov:verify` verde (typecheck, lint, `lint:channels`, `lint:role-rank`, `test:unit`).
`lint:channels` **doesn't** complain about "elevenlabs": the forbidden pattern
  (`scripts/lint-channels.pattern.ts`) cobre provedor de **canal** (`waha`, `meta_cloud`,
`zernio`), and AI service is named loosely in `lib/ai/` — like `openai` and `anthropic` already
they are. **But** citing the channel provider in a comment within `lib/ai/` fails (the turnstile reads
the entire file): `sintetizar.ts` cited the provider's `sendVoice` and fell through the gate on 2026-10-30.
- Migration from Phase 6 versioned **+ line in `supabase/migrations/MANIFEST.md` + appendix
idempotent at `supabase/baseline.sql`**. Without the appendix, the change **does not reach the
  self-hosters** (`CLAUDE.md:440`).
- New tests: service pairing, `texto-falavel`, voice-in-ceiling, idempotent-voice.
- Spec e2e registered in `SPECS_PARTE_*` or in `FORA_DO_CI` **with written reason** —
`tests/unit/e2e-cobertura-completa.test.ts` deprecates orphan spec.
- Visual evidence in `evidence/voz-elevenlabs/` (versioned — visual QA doctrine in `CLAUDE.md`): audio
received becoming text, and voice note leaving the real WhatsApp.

---

## 7. Riscos

1. **Cost per character is surprising.** Mitigated by Phase 4 coming before 5, and by default
   `voz_enabled=false`.
2. **`convert: true` from WAHA does ffmpeg in WAHA's container.** High volume of voice affects the load
there, not in ours — measure before promising an audio campaign.
3. **Latency.** TTS adds ~1-3s per turn. With `voz_quando='espelhar'` only those who have already sent it pay
audio, and this client tolerates more.
4. **Scribe diarization inflating the derivative** (§3) — discard in MVP.
