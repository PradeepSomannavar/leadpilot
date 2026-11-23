---
description: Runs ONE session of the DeskcommCRM gov-loop (one governance feature, then exits)
---
Run the DeskcommCRM gov-loop protocol (Service Governance): read `loop/LOOP.md` and follow it
exactly. Only lane: core.

Reminders to follow even before reading the file: one session delivers ONE feature; state is read
from disk and written back to disk; run gov-verifier before any passes:true (`features.json` is
changed only via `node loop/update-feature.ts`); never git push; the authoritative domain doctrine
is this repo's `CLAUDE.md`.
