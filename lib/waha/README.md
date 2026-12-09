# lib/waha/

> Placeholder. Real customer will come from Spec 03 — WhatsApp via WAHA Plus.

Expected scope:

- `client.ts` — wrapper HTTP do WAHA (auth via `X-Api-Key` plaintext; nunca query string)
- `signature.ts` — HMAC check SHA512 of webhooks with `crypto.timingSafeEqual`
- `throttle.ts` — anti-banimento (1 msg/1.2s + jitter ≤800ms; campanha 1 msg/5s)
- `stop-detection.ts` — regex `/STOP|PARAR|SAIR|UNSUBSCRIBE/i`
- `media.ts` — upload to Supabase Storage first, URL to WAHA
- `types.ts` — canonical payload types WAHA (Zod-validated)

## Critical rules (Spec 03 — advanced here)

1. Auth: env from WAHA receives **hash SHA512 hex**; client sends plaintext at `X-Api-Key`
2. Engine NOWEB default; subscribe `message.any` (not just `message`); treat `fromMe=true` without duplication
3. Groups (`chatId.endsWith("@g.us")`): never seen contact/lead nor go through 1:1. Group **connected** at `channel_session_groups` enters the inbox by `lib/groups/ingest.ts` (sender is `p.author`, the AI never responds); group off is discarded. The session filter `ignore.groups` is decided by `definirRecebimentoDeGrupos` (reads first, only writes when it differs) and resynchronized on connection/reconnection (`lib/groups/sincronizar-filtro.ts`)
4. Idempotence: `unique (organization_id, external_id)` + capture `code === "23505"`
5. Cron `recover-stuck-messages`: `status='sending'` >5min ago → `failed`

## Sessions and local booking

`lib/channels/connect-waha.ts` reserves identity per organization and Idempotency-Key before creating/starting remote. Unknown error 409/422 is not success; customer requires known envelope, exact identity and post-condition. Failure preserves FAILED and the identity; retry reuses the same session via reservation. There is no automatic destructive compensation. `tier=CORE` does not imply a limit of one session; the 2026.7.2/NOWEB test only reaches two SCAN_QR_CODE, without pairing or sending.
