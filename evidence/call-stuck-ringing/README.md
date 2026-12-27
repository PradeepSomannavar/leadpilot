# Connection stuck on ringtone — proof on the screen

Ambiente: local stack (`ubuntu-local-installer.sh`), `baseline.sql` database, no optional envs.
`organizations.onboarded_at` was marked directly at the database to skip onboarding,
which is not what is in evidence.

Route (`prova-ligacao-presa.mjs`): inserts a received SIP line into `voice_calls`
`ringing` created 10 minutes ago (the state the VPS was in), enter as owner and open
`/app/inbox`, call `POST /api/v1/cron/recover-stuck-calls` and check the screen.

Output measured on 2026-11-04:

```
ANTES: banner visível = true
cron: 200 {"data":{"scanned":4,"ended":4,"organizations":1}}
banco: ended timeout
DEPOIS (mesma aba): banner visível = false
DEPOIS (recarregada): banner visível = false
```

`scanned: 4`: the three extra lines were left by the previous attempts of the
same script (before onboarding was skipped).

- `1-before-banner-fantasma.png`: The "Voice Call Received" banner without anyone calling.
- `2-after-cron-without-banner.png`: same screen after cron, reloaded.
