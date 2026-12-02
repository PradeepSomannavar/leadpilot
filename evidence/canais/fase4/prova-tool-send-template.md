# The `send_template` tool closes the cycle — and what is NOT covered in it

Phase 4, Task 5. The full path, from the veto to the exiting template:

```
gate messaging_window veta texto livre
  → reason nomeia a ferramenta: "use send_template"
    → tool renderiza o texto que o lead vai ler
      → runBeforeSend({ isTemplate: true, body: renderizado })
        → stop / lgpd / pacing / promise / spinning / disclosure CONTINUAM valendo
          → channel.send({ template: {...} })
            → POST /api/v1/messages type=template
              → sendTemplateForSession → sendTemplate → Graph API
```

## Two decisions that avoid bypass

1. **The `body` in the string is the RENDERED** template, not its name. The gates of
promise, spinning and disclosure evaluate exactly what the contact will read — without
Therefore, "using template" would be the AI's way of promising what the table prohibits.
2. **`isTemplate` lives within `messagingWindow`**, not in a top field of the
context. A global `ctx.isTemplate` would invite other gates to query it, and the
bypass would come back through the back door. There is a test asserting that the top of the context
does not have this field.

## Idempotency: the key remains the text

The rendered `body` is what goes into the idempotency hash of the `(job_id, seq)` ledger.
Changing the key to "template name" would make two sends with **different values**
collide, and the second would become `already_sent` without having left — message lost in
silence, on the path that costs the most.

## ⚠️ What is NOT covered, measured by sabotage

I removed gating by capability (`delete rawTools.send_template`) and **no tests
reddened**. The wire inside `lib/agent-engine/agent/inbound-turn.ts` is not
coberto.

What **is** tested:
- a decision (`capabilitiesOf(provider).requiresTemplates`) — capabilities matrix
- gate and template recognition — 10 cases
- a rendering — 6 cases
- the translation of the outcome — 6 cases
- `sendTemplate` — 8 cases + actual shipping
- the handler with `type: template` — 13 cases + 2 sabotages
- o adapter Meta — 12 cases + actual shipping

What **isn't**: assembling the tool in turn and gating. Testing them requires a turn
complete (pool, LLM, job), which is why the tests in that file live in
`tests/invariants/` with real Postgres.

Declared rather than hidden. Sabotage that goes green is the only way to find out
that a line has no one watching it — and it is a named debt, not an anonymous gap.
