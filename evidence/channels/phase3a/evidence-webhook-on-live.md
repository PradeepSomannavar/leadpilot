# Live proof of Meta webhook — 2026-07-28

Complete string, no mock at any point: **Meta real → public HTTPS → verification
HMAC SHA-256 → effect on the bank**.

## Assembly

| Ask | Value |
|---|---|
| App | `1296891732408534` |
| WABA | `2434045433735175` (test number `+1 555-632-0979`) |
| Tunnel | `cloudflared` quick tunnel → `https://<efêmero>.trycloudflare.com` |
| Callback | `<túnel>/api/v1/webhooks/meta/<webhook_path_token>` |
| Session | line `channel_sessions` with `provider='meta_cloud'` (exercises the marked union of migration 0087) |

I chose tunnel instead of deploying on VPS: same proof, zero infrastructure changes, and the
endpoint dies alone when the session ends.

## What was measured

1. **Local handshake** — `GET` with verify token right returns `PROVA123` in text
pure; with wrong token, **403**.
2. **Handshake via tunnel** — same response (`TUNEL456`) via public URL.
3. **Registro na Meta** — `POST /{app-id}/subscriptions` → `{"success": true}`.
This means that **Meta called our GET and accepted the challenge**: she just
records after checking.
4. **The tunnel recorded 3 requests** (`cloudflared_tunnel_total_requests`),
   `cloudflared_tunnel_request_errors 0`.
5. **WABA inscrita no app** — `POST /{waba-id}/subscribed_apps` → `{"success": true}`.
6. **Sync contra a API real** — `{"inserted":6,"updated":0,"unchanged":0,"disabled":0}`.
7. **Evento de verdade** — criei o template `deskcomm_prova_webhook_0088` (pt_BR,
UTILITY, 2 parameters on the body). `PENDING` was born.
8. **Meta approved and the webhook arrived on its own.** The line turned:

```
deskcomm_prova_webhook_0088 | APPROVED | 2026-07-28 17:41:21.726+00
```

No action from me between step 7 and 8 — the `updated_at` is from the handler, not from a
my command.

## Real bug that only the live test revealed

Meta sends `reason: "NONE"` for an **approved** template. The handler stored the literal;
sync (`template-sync.ts`) normalized it to `null`. **The same column with two
conventions**, depending on who wrote last — and the screen would announce a reason
of non-existent refusal.

Fixed moving `normalizeRejectedReason` to pure module
(`lib/channels/meta/webhook.ts`) and making both writers use the same rule.
Locked by test + sabotage verified.

No unit test would catch this: both sides were right in isolation.

## Reproduzir

The tunnel is ephemeral — the URL of that time is already dead. To repeat:
`cloudflared tunnel --url http://localhost:3007`, registrar a subscription com o
app access token (`<app_id>|<app_secret>`), and create a template via the Graph API.
