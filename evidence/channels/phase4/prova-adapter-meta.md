# The official adapter talks to Meta — Phase 3b

Literal output in [adapter-meta-real.txt](evidence/channels/phase4/adapter-meta-real.txt):

```
isConfigured: true
destinatario resolvido: 5531998966398
ENVIADO: {"externalId":"wamid.HBgMNTUzMTk4OTY2Mzk4FQIAERgSNkQwQjNDNjVCMkVGODhBMzFCAA=="}
```

Full path through the seam: `getAdapter("meta_cloud")` → `resolveRecipient` (E.164 in
digits, without `+`) → `send` → Graph API → `wamid`.

## What this submission unintentionally proved

**Free text** was accepted. Cloud API refuses free text outside of the 24-hour window
with `131047` (re-engagement). If it passed, **the window is open** — and it only opens
when the contact writes.

In other words: the repo owner replied to one of the templates sent in previous tasks, the
window opened, and free text was now allowed. It's exactly what
`isWindowOpen(now, last_inbound_at)` calcula (`lib/agent-engine/guardrails/messaging-window.ts`).

The rule implemented as a pure function was observed happening on the real platform —
it proves better than any mock, and no one designed it like that.

## The three traps that the adapter solves (measured, not deduced)

1. **There is no "session".** The `phone_number_id` goes in the URL, not in the body. In the body,
Meta returns 400 without explaining. There is a test stating that the body **doesn't** have
   `session`.
2. **Recipient is E.164 in digits.** No `@c.us`; a `+` survivor becomes
   `(#131009) Parameter value is not valid`.
3. **Audio only becomes a voice note with `voice: true`.** Without the flag, a `.ogg/opus` arrives
as music attachment. And Meta **doesn't convert** — the unofficial channel converts
us, not this one.

## Sabotage (12 cases)

| Sabotagem | Vermelho |
|---|---|
| audio without `voice: true` | the case of the voice note |
| not normalize the phone | the case of E.164 |
| let group pass | the group case |
| launch instead of noop without credential | the case of noop |

Each restored, 12 greens back.
