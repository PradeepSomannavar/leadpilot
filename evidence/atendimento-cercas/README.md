# Service, notices and QR — integration candidate

Destino: **core**. These are corrections to the common operation of customer service, business and
connections, which needs to work without extension activated. Do not change policy
paper, product time tolerance nor schema.

Original contribution: @webtecnica, PRs #3452, #3438 and #3423. The four commits
originals were preserved by merges. Basis of this integration: main
`18ca52b1429762df60070c4807aacacd0de1f0d7`.

## Proof observed locally

Existing focused tests passed before adjustments: **7 files, 75 cases**.
The discriminating cases added were initially **14 red / 27
green** before correction; the same cutout was **41 green** after adjustment.
By adding controls to the empty receipt, the proof against the original code was
**16 red / 26 green**, followed by **42 green** in the same cutout. A
final extended regression was **11 files,
206 green cases**, with one worker and no file parallelism. The four
selected fences passed **62 cases**. ESLint of the 19 files TypeScript
changed, channel lint and parsing passed; the last one is not typecheck.

- The responsible query with error refuses the operation. Controlled disputes
  occur between database-independent responses: snapshots do not share
  reference with persisted state. The comparison of responsible and the receipt of
  RPC needs to confirm release before resumption effects. Remain
  the `ai_opt_out` tests, `force_human` restoration and isolation by org.
- Replaying the old notice uses a one-second allocation before the UPDATE.
  The limits of 1 ms and 1500 ms, on both sides, also refuse. Separate instants
  by 1 µs they are distinct; UTC and equivalent offset are the positive control. The SDK
  Installed Realtime keeps `timestamptz` as string, and triggers use the same
  `now()` of the transaction. No approach window was created.
- Pairing happens after the initial reading, before writing. The condition
  is evaluated in the UPDATE of both the archive and the webhook fallback. O
  control keeps the archive of the QR that remained without a number. No receipt
  archiving, warnings are not terminated by a removal that did not happen.

These tests use doubles at the database border and **do not prove RLS, locks or
browser behavior**. The complete logs for this session are in the report
private screening, outside the repository.

## Test prepared for CI, not yet performed in this session

Existing Specs already included in parts of the E2E workflow:

- `central-avisos-destino.spec.ts`: button refuses to return the colleague's conversation;
  control by the owner returns; persisted state query; Royal CAS of the PRC
  returns empty SETOF when receiving old responsible. Own organization, with
  Explicit `all` visibility to distinguish read from release permission.
- `sons-dos-avisos.spec.ts`: assignment, gain and loss in the first UPDATE of the tab;
observed channel subscription, actual triggers and endpoint, visible warning and capture.
  It also exercises the accuracy compatibility of the two database transports.
- `whatsapp-pareamento-por-codigo.spec.ts`: synthetic QR image in browser,
  expiration by real webhook, archiving and free seat in the database, session resumed
  via the wizard API and connection visible again. Preserve existing evidence
  pairing code and audit.

The QR and test transport are synthetic: there was no physical pairing. A
wizard resumption is called by the API; your click was not exercised by the
new case. Deterministic concurrency was measured in unity; the new E2E
checks the actual CAS contract, without asserting a simultaneous HTTP dispute.

No build, full typecheck, Docker, local database or VPS were performed.
The candidate remains in **DRAFT**, awaiting checks and independent review.

## Live system and limits

Input/output: Inbox button → resumption rule → authorization, event
`ai.handoff_resolved`, continuity and audit; business change → trigger →
events → warning destined for the pipeline; status webhook → archiving → counter
of the plan and closure of health/pause notices. No isolated part was created nor
screenless configuration.

Loopback: reading error or dispute refuses return; the operator receives
refuse and can recharge. Failure to read events keeps silence instead
to invent change. Failure to discard preserves the line for the normal path;
Closing of notices is subsequent to receipt of filing.

The explicit assignee precondition has been added to the HTTP path of the
button. This integration does not reset the policy for other callers. The reading
lease and session UPDATE did not become a transaction between tables.

## Review completion — pending confirmation in hook

The actual hook was tested with a pending Promise at the query boundary. A
first test had **7 failures and 2 green controls**: change of organization,
person, lack of organization, dismantle and remove the person responsible. The visit
A→B→A needs a new generation and memory of the current context.

The generation is an object with cancellation in the cleanup, like the current channel of the
Realtime. An answer only delivers if that generation is still active. The memory
also records the duration of the person responsible: removing and reassigning does not revalidate the
consultation of the previous assignment. This additional control had **1 failure and 9
green controls** before validity adjustment.

The final cut consisted of **4 files and 56 cases**, including **10 new cases**
and the attribution, stamp, and endpoint regressions. Irrelevant update with
same owner is positive control. The stamp and status of the confirmed transaction
they continue to be those of consultation; no new rule was created for status or order
of warnings. ESLint of the two changed files and diff check passed. There was no
browser, banco, build ou typecheck completo neste complemento.
