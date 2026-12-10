# Refuse SIP connection via screen — before and after

Ambiente: local stack (`ubuntu-local-installer.sh`), `baseline.sql` bank, **without WaCalls**
configured (installation only with SIP telephony). Onboarding marked as completed directly at the bank.

Route (`prova-recusa-sip.mjs`): inserts a SIP line received `ringing`, enters as owner,
open `/app/inbox`, click on **Refuse call** on the banner, read the bank and reload the page.

Measured on 2026-11-04, the same evidence against both images from the app:

```
[antes]  resposta do /reject: 503,503,503
[antes]  banco: ringing -
[antes]  depois de recarregar, banner visível = true

[depois] resposta do /reject: 200
[depois] banco: ended declined
[depois] depois de recarregar, banner visível = false
```

Image from `main` previous:

- `antes-1-tocando.png`: the SIP call banner playing.
- `antes-2-depois-do-clique.png`: after **Refuse call** (503); the banner disappears from memory.
- `antes-3-recarregada.png`: the page reloaded; the banner returned.

Image from this branch:

- `depois-1-tocando.png`: the same banner.
- `depois-2-depois-do-clique.png`: after **Refuse call** (200).
- `depois-3-recarregada.png`: the page reloaded; the banner does not return.

Not measured here: half of the voice worker (the AudioSocket that finds the line terminated and
turns off without opening the AI). The local environment does not have Asterisk; this half is proven in the
wire test `workers/voice-agent/thread-rejected-through-screen.test.ts`.
