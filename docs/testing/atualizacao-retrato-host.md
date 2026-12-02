# Age of last conference on update screen

The version information comes from the last heartbeat recorded at `system_version`.
More than 30 minutes without new information makes this portrait old. The answer
from the owner at `GET /api/v1/system/version` takes `agent_stale` and
`agent_last_seen_at`; the 24 hour limit of `agent_online` remains separate.
At exactly 30 minutes the portrait is still recent; one millisecond
then it becomes old.

When this portrait does not announce an update, the panel informs the time of the last
conference and guides check the server connection. This intermediate state
does not add manual control. The existing offline agent branch continues
offering this path. A new version already announced continues with the button
«Update now», even when the portrait has become old.

## Test prepared

The case «old portrait informs the last conference without anticipating the command
manual", in `tests/e2e/system-update.spec.ts`, uses the existing synthetic owner,
login with MFA and heartbeat via real endpoint. Only the age of the synthetic line is
prepared directly at the suite's local bank; the read route, the hook and the
panel do not receive mocks. The case confers four states:

1. Heartbeat recent allows you to confirm that the version is the most recent.
2. 31-minute portrait shows the last conference and connection orientation,
   without manual control or confirmation that it is up to date.
3. 31-minute portrait with new version announced keeps «Update now».
4. Agent with no news for 25 hours maintains the existing warning and manual command.

Screenshots of old and offline states are written to
`evidence/retrato-host-3504/` and attached to the test result. The new files
from this directory also enter the existing CI collection when the case passes.
The fixture restores a recent heartbeat to `finally`, even when something
assertion fails. The exact 30-minute boundary and the 24-hour boundary are measured in
Unit test of the route, with controlled clock.

**Condition:** screen proof prepared; still no execution of this case in the IC.
Targeted component and route testing is not proof of UX. E2E prepares the
host silence and does not use cron, DNS or agent bash on a VPS.

## Integration

Destino: core. Updating the installation is a common operation even without
active extensions. The existing flow feeds the panel from
`system_version` and reads it again every five seconds while the screen is
open; a new beat ends the warning. Reading does not create mutations or new ones
audit activity. The door and the owner's identity remain the same.
The return of this correction is the next heartbeat, consumed by the same route and
through the panel; there is no automatic learning or new configuration. The map
`docs/architecture/atualizacao-self-service.architecture.json` records age
on the existing connection between the bank, the route and the screen.

Original implementation of @webtecnica in PR #3504, preserved in ancestry
of adaptation.
