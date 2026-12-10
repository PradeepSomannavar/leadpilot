---
type: doctrine
project: DeskcommCRM
---

# WAHA and anti-ban

> Extracted **literally** from `CLAUDE.md` («WAHA» section) so the input file fits into the
> Claude Code 40k character limit. `CLAUDE.md` keeps the hard rule and points here;
> here is the complete text, with reasons and measurements. In disagreement, **this** text is valid (it is the original, copied literally), and `CLAUDE.md`'s summary is corrected.

- Image NOWEB pinned by architecture: `latest-2026.7.2` on x86 and `noweb-arm-2026.7.2` on ARM64. The local test created two simultaneous CORE sessions up to `SCAN_QR_CODE`; does not prove pairing, two `WORKING` accounts or sending. Do not block second session per tier: check structured response and post-condition of the operation.
- Engine NOWEB default; WEBJS only if you need animated stickers / buttons
- Auth: env from WAHA receives **hash SHA512 hex** from api key; client sends plaintext at `X-Api-Key`
- Webhooks: HMAC SHA512 with `crypto.timingSafeEqual`
- Anti-ban: throttle 1 msg/1.2s + jitter ≤800ms. Campaign 1 msg/5s. Warm-up 7-14d. Copy spinning. Trigger window 7am-10pm (Sunday RELEASED by default since 2026-08-20; window is knob per channel). RESPONSE window per channel (0495, `channel_knobs.resposta_*`), which inherits the trigger window when empty — only `inbound_turn`/`case_reply_turn` read it
- STOP detection: the rule lives in `lib/opt-out/deteccao.ts` and is the SAME on both sides —
the ingestion (which writes `is_blocked=true`) and the agent runtime. **It is no longer the word
  solta:** only blocks ISOLATED word (whole message = the word) or cessation verb
with OBJECT OF COMMUNICATION ("stop sending me", "leave the list"). While there were two
rules, intake blocked the patient who asked "is there a way to stop the pain?" — measured in
clinic, 12 false positives in a corpus of 32 niche phrases.
Covers Portuguese and Spanish, at both levels (unequivocal and ambiguous) — a PR was needed
in addition to #275 (which only covered unambiguous vocabulary) for Spanish to gain the
ambiguous layer and constructions with trapped pronoun ("escribirme"). To see the vocabulary
in effect without relying on this line:
`sed -n '/PALAVRAS_DE_OPT_OUT/,/^]/p' lib/opt-out/deteccao.ts | grep -E '^ *"'`, and the control phrases in
  `tests/unit/opt-out-deteccao.test.ts`.
The Jev (`lib/ai/decision/requests.ts`) is only asked where this rule said no, and never blocks
nobody — at most opens a notice in the Central ("Warn the team"): the rule remains the only one that blocks
  (cerca: `tests/unit/jev-nunca-cala-bloqueia-nem-responde.test.ts`).
- Media: upload to Supabase Storage first, pass URL to WAHA (not inline base64)
- Multi-device: sign `message.any` (not just `message`); treat `fromMe=true` without duplication
- Groups: **only those connected** enter Connections › Groups (`channel_session_groups`). The linked group becomes a conversation `is_group` with a contact `kind = 'whatsapp_group'` that never enters the pipeline, list, campaign or AI; the sender is `p.author` (never `p.from`), recorded at `messages.metadata.group_sender` (`lib/messaging/remetente-de-grupo.ts`). For group conversations, the bank issues `message.group_received`, not `message.received`, and automatic routing skips the group. The filter `ignore.groups` of WAHA is a property of this functionality (`definirRecebimentoDeGrupos`); compatibility and convergence do not touch it. Spec: `docs/superpowers/specs/2026-09-23-groups-in-inbox-design.md`
- Cron `recover-stuck-messages` (`app/api/v1/cron/recover-stuck-messages/route.ts`, scheduled at `scheduler` of `docker-compose.prod.yml`): mark `status='sending'` >5min ago as `failed` **and open notice in Central** (`agent_inbox_items` kind `message_send_stuck`). Do not touch `queued`: this state has an owner (in the QR channel, the watchdog rescue; the message from the person or agent that the channel ordered to slow down, the `lib/messaging/reenvio-desacelerado.handler.ts` — who are the owners, with why, is an exception to the rule in `docs/business-rules/00-business-rules-catalog.md`), and failing to do so would lose the message that was going to go out. But it doesn't make it invisible: an expired `queued` on a connection that has already returned to WORKING becomes a notice in the Central (`avisarEsperaEsquecida`), without changing its status: 15 minutes for the one that was waiting for the connection, 50 minutes for the one that may have a new attempt scheduled, and none for more than 24 hours. Don't resend — double sending is worse than not sending at all
