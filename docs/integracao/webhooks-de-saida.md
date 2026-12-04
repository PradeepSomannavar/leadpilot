# Outbound Webhooks — Receiver's Guide

> **Who is it for:** whoever maintains the system that RECEIVES the notice of the action
> **"Notify another system (webhook)"** of CRM automations.
> **What responds:** what arrives in each request, how to check that it came from
> CRM, how to refuse a captured and repeated request, and how to recognize a
> Retry (or a Resend) as the same delivery.
> **Source of truth in the code:** `lib/automation/actions/call-webhook.ts`.
> The reference vector table at the end of this guide is read by
> `tests/unit/webhooks-de-saida-documento.test.ts`, which checks each value
> against the sender and actually runs the Node example below against it;
> `lib/automation/actions/call-webhook.test.ts` checks the same vector in an
> actual delivery.

---

## 1. What arrives

A `POST` with `Content-Type: application/json` and this body:

```json
{
  "event": "lead.created",
  "occurred_at": "2026-01-01T00:00:00.000Z",
  "happened_at": "2025-12-31T21:00:00.000Z",
  "delivery_id": "209f529f-3a34-5ccb-9486-5e20cd48fb45",
  "data": { "lead": { "id": "lead-1" } }
}
```

| Field | What is |
|---|---|
| `event` | The type of event that triggered the automation (the same as the `X-Deskcomm-Event` header). |
| `occurred_at` | The time at which the CRM assembled this delivery (the automation trigger or the Resend click), in ISO-8601 UTC with milliseconds. It's what the field has always been. Automatic retries of the same shot, seconds later, repeat the body and therefore this value. To measure the age of the request, prefer the `t` inside the `X-Webhook-Signature` (section 3): it is the sending time of **each attempt** and is also covered by the signature. |
| `happened_at` | The time at which the **fact** happened (the lead was created, the step changed...), in ISO-8601 UTC with milliseconds. It's the same across attempts and Resend, and can be hours or days old (an automation delayed by the WhatsApp submit window, a Resend clicked days later). Use it to order the facts in your system; never to refuse old request. |
| `delivery_id` | The delivery id — the same value as the `X-Webhook-Delivery` header. |
| `data` | Event data, with public projection of the lead, contact and appointment when they exist. |

## 2. The headers

| Header | When it comes out | What does it mean |
|---|---|---|
| `X-Deskcomm-Event` | always | The type of event. |
| `X-Webhook-Delivery` | always | **delivery ID** (a uuid). It is the same for all attempts at the same delivery **and** on the Resend button on the activity screen. It's the key to deduplication. |
| `X-Webhook-Attempt` | always | Attempt number: `1`, `2`, `3`… Resend continues counting (if the delivery has already had 3 attempts, Resend arrives with `4`). It's informative — the deduplication key is Delivery. |
| `X-Webhook-Timestamp` | always | **Sending this attempt** time, in unix seconds. It changes with each attempt. **Informational:** no subscription covers it. For the time window, use `t` of `X-Webhook-Signature`. |
| `X-Webhook-Signature` | with secret | `t=<timestamp>,v1=<hex>`, where `v1 = HMAC-SHA256(segredo, "<t>.<delivery>.<corpo cru>")`. Covers the time and id in addition to the body. |
| `X-Deskcomm-Signature` | with secret | **Legacy.** `HMAC-SHA256(segredo, corpo cru)` in hex, without time or id. It continues to come out exactly the same during coexistence; his departure will be announced in the release notes as a change that requires action. |

**What the subscription covers.** The `v1` of `X-Webhook-Signature` authenticates the
`t` that goes inside him, the `X-Webhook-Delivery` and the body — and that's it. The
headers `X-Deskcomm-Event`, `X-Webhook-Attempt` and `X-Webhook-Timestamp`
**are not authenticated**: whoever captures a request can exchange them without the
signature, stop checking. In particular, the only signed copy of the time of
sending is `t` inside `X-Webhook-Signature`. A receiver that measures age
by `X-Webhook-Timestamp` and checks the HMAC with `t` accepts a request
old time repeated with `X-Webhook-Timestamp` replaced by the current time. Use the
`X-Deskcomm-Event` and `X-Webhook-Attempt` only for logging and routing; the type of
The event that counts is the `event` of the body, which is signed.

Without a secret configured in the action, the two signatures do not come out — there is nothing
sign. Header names are contractual: they do not change in a software installation.
own brand.

## 3. How to check, step by step

1. **Read the RAW body**, the bytes exactly as they arrived, before any
   `JSON.parse`. Reserialize JSON changes spaces and key order, and the
   signature stops beating.
2. **Demand `X-Webhook-Signature`.** If he didn't come, refuse — **no**
   fall to `X-Deskcomm-Signature` legacy as an alternative: whoever captures one
   delivery erases the `X-Webhook-Signature`, maintains the legacy (which only covers the
   body and is valid forever) and repeats the request whenever you want, without the
   window from step 3 be consulted. Accepting the legacy only makes sense as long as the
   CRM that sends has not yet been updated (section 8).
   **Separate `t` and `v1`** from `X-Webhook-Signature`: pairs `chave=valor`
   separated by a comma. Ignore keys you don't know — future versions
   you can add others (`v2=`…) without breaking those who already check `v1`.
3. **Refuse if `|agora − t| > 300` seconds**, with `t` inside the
   `X-Webhook-Signature` — never with `X-Webhook-Timestamp`, which is not
   signed (section 2). That window is what makes it useless
   a request captured and repeated later. The 300s is the recommendation; to
   window is yours.
4. **Calculate** `HMAC-SHA256(segredo, "<t>.<delivery>.<corpo cru>")` in hex, with
   the `t` as it came in the header and the `delivery` from `X-Webhook-Delivery`.
5. **Compare in constant time** (`crypto.timingSafeEqual` in Node,
   `hmac.compare_digest` in Python). A common comparison (`===`, `==`) returns
   earlier on the first different character, and the response time leaks the
   signature gradually.
6. **Deduplicate by `X-Webhook-Delivery`**: save the ids already processed. Se
   When one arrives that you have already processed, reply `2xx` without processing it again —
   Otherwise, CRM understands how it failed and tries again. **24 hours** of memory
cover automatic retries, which end in seconds. The Resend
**no deadline** (section 4): it can arrive days later with the same ID. Se
Processing the same delivery twice is expensive for you (lead or billing
duplicate), store the ids in persistent storage — for example, a
a unique key on `delivery_id` in your database — instead of a cache that
   expira.
7. **Reply quickly** with `2xx` and leave the hard work for later. The CRM
wait a maximum of **10 seconds** per attempt, make up to **3 attempts** per
delivery (waiting 1 s and then 5 s in between) and treats any status outside
`2xx` as failure. Redirect (`3xx`) **not followed**: counts as
failure.

**Clock.** The window compares your server time with that of the CRM. Keep the
clock synchronized by NTP; a clock several minutes away makes every delivery
be refused.

## 4. Retry and Resend

- **Automatic retry:** same body, same `X-Webhook-Delivery`,
  `X-Webhook-Attempt` subindo, `X-Webhook-Timestamp` e
  `X-Webhook-Signature` values for each attempt.
- **Resend** (button on automation activity screen): same
  `X-Webhook-Delivery` da entrega original, `X-Webhook-Attempt` continuando a
count. The body is **reassembled with the current data** of the lead and contact.
As the id is the same, a receiver that **still keeps** that id discards the
Resend by deduplication. This is on purpose: Resend exists for
delivery that **did not arrive**, not to send again one that has already arrived. THE
button has no deadline — the Resend may arrive much later than 24 hours after
step 6 of section 3, and is only discarded if you still have the id saved.
- **When the id changes:** the delivery id is derived from the event, automation,
**position of the action** in the automation **and the list of actions** of the automation (type and
configuration of each one, without the secret). If someone changes actions — edit,
reorder, add or remove any — between the shot and the
Resend, the Resend comes out with a **new** id, and you process it as delivery
new. It **never** comes out with the id of another action from the same automation: the list
enters the id precisely so that an action that inherited the position of another does not
also inherit its id, and be discarded as a duplicate without having been
processed. Changing just the secret does not change the id.

## 5. Example in Node (18 or newer)

```js
import { createHmac, timingSafeEqual } from "node:crypto";

const JANELA_EM_SEGUNDOS = 300;

/**
 * cabecalhos: nomes em minúsculas (como `req.headers` do Node entrega).
 * corpoCru: string ou Buffer com o corpo exatamente como chegou.
 */
export function verificarWebhook({ segredo, cabecalhos, corpoCru, agoraEmSegundos = Math.floor(Date.now() / 1000) }) {
  const entrega = cabecalhos["x-webhook-delivery"];
  const assinatura = cabecalhos["x-webhook-signature"];
  if (typeof entrega !== "string" || typeof assinatura !== "string") return false;

  const partes = {};
  for (const par of assinatura.split(",")) {
    const i = par.indexOf("=");
    if (i > 0) partes[par.slice(0, i).trim()] = par.slice(i + 1).trim();
  }
  const t = partes.t;
  if (!/^\d+$/.test(t ?? "") || !/^[0-9a-f]{64}$/.test(partes.v1 ?? "")) return false;
  if (Math.abs(agoraEmSegundos - Number(t)) > JANELA_EM_SEGUNDOS) return false;

  const esperado = createHmac("sha256", segredo).update(`${t}.${entrega}.`).update(corpoCru).digest();
  return timingSafeEqual(esperado, Buffer.from(partes.v1, "hex"));
}
```

In Express, read the raw body with `express.raw({ type: "application/json" })`
(not `express.json()`) and pass `req.body` as `corpoCru`. After
`verificarWebhook` devolver `true`, confira o `X-Webhook-Delivery` contra os
ids already processed.

## 6. Example in Python (3.9 or newer)

```python
import hashlib
import hmac
import re
import time

JANELA_EM_SEGUNDOS = 300


def verificar_webhook(segredo, cabecalhos, corpo_cru, agora_em_segundos=None):
    """corpo_cru: bytes exatamente como chegaram (ex.: request.get_data() no Flask)."""
    cab = {k.lower(): v for k, v in cabecalhos.items()}
    entrega = cab.get("x-webhook-delivery")
    assinatura = cab.get("x-webhook-signature")
    if not entrega or not assinatura:
        return False

    partes = {}
    for par in assinatura.split(","):
        chave, _, valor = par.partition("=")
        partes[chave.strip()] = valor.strip()
    t, v1 = partes.get("t", ""), partes.get("v1", "")
    if not re.fullmatch(r"\d+", t) or not re.fullmatch(r"[0-9a-f]{64}", v1):
        return False

    agora = int(time.time()) if agora_em_segundos is None else agora_em_segundos
    if abs(agora - int(t)) > JANELA_EM_SEGUNDOS:
        return False

    esperado = hmac.new(segredo.encode(), f"{t}.{entrega}.".encode() + corpo_cru, hashlib.sha256).hexdigest()
    return hmac.compare_digest(esperado, v1)
```

## 7. Reference vector

To check its implementation without depending on CRM. The values were
calculated independently, and this table is read by the project test:
If a value here fails to match what the CRM signs, the test fails.

| | |
|---|---|
| Secret | `segredo-de-exemplo-nao-use-em-producao` |
| `t` from `X-Webhook-Signature` (the same value comes out at `X-Webhook-Timestamp`) | `1767225600` |
| `X-Webhook-Delivery` | `209f529f-3a34-5ccb-9486-5e20cd48fb45` |
| Raw body (one line, no spaces) | `{"event":"lead.created","occurred_at":"2026-01-01T00:00:00.000Z","happened_at":"2025-12-31T21:00:00.000Z","delivery_id":"209f529f-3a34-5ccb-9486-5e20cd48fb45","data":{"lead":{"id":"lead-1"}}}` |
| `X-Webhook-Signature` esperado | `t=1767225600,v1=bccb00c040649c7e2618d9cd4a3bc79ade96d5dd939c0fb11f26064c538e57a5` |
| `X-Deskcomm-Signature` (legado) esperado | `6aa08c69080a291fadcdd6913d78e79dbd2705a95b3cf87c8a0018491a1a8dab` |

With `agora = 1767225610` the check passes; with `agora = 1767225901`
(301 s later) she refuses.

## 8. Migrating from legacy header

Anyone who checks `X-Deskcomm-Signature` today does not need to change the conference
agora: it still comes out the same. The body gained two fields, `delivery_id` and
`happened_at` (the time of fact), and no field that already existed changed its
significado: or `occurred_at` remains the time at which the CRM set up the delivery.
If your system measures the age of the request by `occurred_at`, it continues
working as before, but the right measure is the `t` inside the
`X-Webhook-Signature`, which is the submission time for each attempt **and** is covered
by signature. The `X-Webhook-Timestamp` takes the same number, but it is not
assinado: measuring the age for it allows an old request repeated with
this header changed (section 2).

To migrate:

1. If you measure the age of the request by `occurred_at`, prefer to measure it by
`t` from `X-Webhook-Signature` (paragraph above).
2. Check out `X-Webhook-Signature` (sections 3, 5 and 6) and, **from
from that moment, refuse the request that arrives without it**. Do not use the
`X-Deskcomm-Signature` as an alternative when v2 is missing: every delivery leaves
with both signatures, and whoever captures a delivery removes v2 and repeats the
request without time limit, because the legacy only covers the body. If you
receives from several CRM installations, accept the legacy alone only from those that
have not yet been updated — never as a general rule.
3. Passe a deduplicar pelo `X-Webhook-Delivery`.
4. Stop reading `X-Deskcomm-Signature`. When it is removed, the notes on the
version let us know in advance.
