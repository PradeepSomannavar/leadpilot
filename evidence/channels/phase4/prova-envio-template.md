# Output works — template triggered by full path

Phase 4, Task 4. **One send**, on the test number, to the repo owner's real WhatsApp.

Literal output in [envio-real-template.txt](evidence/channels/phase4/envio-real-template.txt):

```
espelho: deskcomm_prova_webhook_0088 (pt_BR) status=APPROVED
hash vigente: ef3bd0e67fc4122b…
resultado: {"sent":true,"externalId":"wamid.HBgMNTUzMTk4OTY2Mzk4FQIAERgSNDIyRkVDRjRERjhFNTMzRTU3AA=="}
```

## What the line `sent: true` cost in checks

None of them are "try and see" — Meta charges per message delivered and only responds
132000/132012 **after** accepting the call:

1. **`bindingState`** — does the bind hash match the mirror's hash? Does the template exist? this
approved? The hash came from the database, not typed: typing it would simulate bind instead of
exercise it.
2. **`missingSlots`** — do all parameters have a value? (white space counts as
   ausente)
3. **`buildComponents`** — the SAME function that feeds the screen form assembles the
payload. One derivation, two consumers.

Only then does the call go out.

## Why is this gate anti-death

`messagingWindowGate` (Task 3) vetoes free text outside the window. Alone, he
would turn follow-up into silence: the model is vetoed, there is nothing to do, and the lead
remains unanswered — the opposite of invariant 4 of the living system.

This is the door the wall needed. The `reason` of the veto **names** the tool
(`send_template`), and Task 5 places it in the model's hand.

## Verified sabotages (8 cases)

| Sabotagem | Vermelho |
|---|---|
| don't check bind | 3 cases |
| do not check missing values | 2 cases |
| send `components: []` in template without parameter | 1 case |

Each restored and the suite back to 8 greens.
