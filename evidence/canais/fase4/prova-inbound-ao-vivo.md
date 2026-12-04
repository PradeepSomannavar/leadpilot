# The official channel starts receiving — proven both ways

2026-07-29/30. Message sent from a real cell phone to `+1 555-632-0979`, delivered
by Meta to the application webhook via public tunnel.

## What came in

```
type=text  body="oi"  external_id=wamid.HBgMNTUzMTk4OTY2Mzk4…  status=delivered
last_inbound_at = 2026-07-29 16:20:28+00
```

The `last_inbound_at` is the item that closes the epic: it is his that
`lib/agent-engine/guardrails/messaging-window.ts` derives the 24h window. Without inbound,
he would never move on the official channel and the Phase 4 gate would veto it **forever** —
the system would only know how to speak via template, with no return.

## The ninth digit, proven with counterproof

The scenario that matters (contact recorded with 13 digits, `wa_id` arriving with 12) **does not
happens alone** — the first measurement did not exercise it because there was no contact
prior, and I almost reported "didn't duplicate" as if it were proof. It was necessary to build it:

| | Resultado |
|---|---|
| WITH `phoneLookupVariants` | **1 contact**, conversation `156fa752…`, recorded format preserved |
| WITHOUT (sabotaged to only search for the raw number) | **2 contacts**, conversation `4fc3474a…` — **duplicated** |

Two conversations for the same person. It is the defect occurring in real data, and it is what gives
sense to the module — without the countertest, "1 contact" does not distinguish repair from luck.

## Dois defeitos meus encontrados aqui

**1. Silent failure I wrote.** The route was `await ingestMetaInbound(...)` and
**discarded the return value**. The insert failed because of `channel_session_id` NOT NULL and the
answer was `{"received": 1}` — "arrived and failed" indistinguishable from "did not arrive."
It cost an hour of diagnosis in the tunnel and Meta, who were right.

Corrigido: the route returns `outcomes` in the body and logs structured. The 2xx continues
(otherwise Meta re-delivery on backoff for hours), but the silence ended.

**2. `wa_identity` is a GENERATED column.** My first `update` of the scenario failed trying
write it down; it derives from `phone_number`.

## Reproduzir

Ephemeral Tunnel (`cloudflared tunnel --url http://localhost:3007`), subscription via
`POST /{app-id}/subscriptions` pointing to
`/api/v1/webhooks/meta/<webhook_path_token>`, and a real message. The subscription was
removed at the end — dead callback causes Meta to retry and may flag the app.
