# Execution queue property

`job_queue` is the engine's internal record of work, identity and lease.
The session client reads state from the organization itself. Direct writing belongs
to internal connection and service client; the worker's dedicated role retains
your own grants, according to [the self-host guide](../deploy-selfhost/README.md).

| Action | Door |
|---|---|
| Check delivery status | Session SELECT, under existing RLS |
| Approve assisted response | fn_reply_action, with actor, MFA, context and review |
| Authorize/repeat commitment delivery | fn_meet_action, with owner, destination and review |
| Create, claim and dispose of work | in-house producers and service; canonical lease |
| Take over talk, suspend organization, LGPD and merge | existing commands/triggers |

The 9020 migration separates these ports by ACL without changing states, indexes,
policies or signatures of human commands. There is no new configuration,
credential or permission on other tables.

The nullable column `job_queue.catalog_presentation_snapshot` starts empty at
legacy lines and does not receive backfill. The old key in the payload DOES NOT authenticate
state: the presentation runtime ignores this key completely. There is no historical cleanup
that deletes valid retakes when the baseline is reapplied.

`catalog_presentation_snapshot` is a reserved execution state. It's not
enqueue entry, even when the enqueue is produced by the scheduler. Your
presence in the INSERT payload rejects the job, even with a null value; a column
filled in the INSERT is also rejected. The in-house producer
legitimate writes the snapshot by UPDATE of the running job, under the original lease;
This migration does not change this acquisition nor authorize data by the name of a role
or by a JSON field. The state's allowlist includes only existing plans and
the four canonical fields of AgentOperation (`organizationId`, `agentId`,
`versionId`, `revision`), without copying the entire context, plus the printout of the
operation without `paused_at` (md5 of the columns that `trg_reply_agent_revision` counts).
Reading validates original plan, scope and identity. Before each shipment,
BeforeSend and sendTurnMessage reconfer this same operation; do not choose
most recent publication to reauthorize the plan. The only exchange is that of
`revision` after pausing and unpausing (which adds 2 without changing the operation): the
resumption accepts the current revision only with the unpaused agent, the same impression
and the connected capacity (`operacaoDepoisDaPausa`, in `lib/ai/agents/operation.ts`).

Turning `contacts.is_anonymized` clears the column in the org/contact itself by
restricted trigger. Deleting the contact continues using the FK with ON DELETE CASCADE.
The producer refuses recording after anonymization. In the same transaction,
first acquire the existing service mutex `fn_service_lock(org,contato)`
and then lock the job with the exact identity/lease. Only then do the UPDATE in
a new instruction, checking non-anonymized contact and `rowCount`. This is the
same contact→job ordering as canonical anonymization; an isolated EXISTS does not
serializes the two producers. The test in two sessions is in
`tests/invariants/queue-snapshot-and-lgpd-concurrency.test.ts`. ACL does not replace
lease, service, and operation cuts into the worker's trusted code.
The direct UPDATE from `contacts.is_anonymized` already passes through the canonical trigger
`fn_contact_redaction_lock`: when the mutex is busy, the attempt is not
wait with the row lock inverted; refuse with `40001/contact_redaction_busy`.
The caller needs to retry the entire transaction. The 9020 retains this port.

Database tests in `tests/invariants/queue-ownership-and-internal-snapshot.test.ts`:
ACL for two tenants, service/worker, claim/lease, RPCs human, cascade and port
of the scheduler. Test preparation does not mean execution; the PR report
should record the actual install/update results and observed limits.

Catalog resumption uses the dedicated column of a row claimed by the
queue, including in a new process. ColumnNULL allows the normal handler path;
Legacy payload does not authorize or decide replay. Missing, invalid or missing identity
changed operation fail closed. The lease is granted before materialization and
again by the canonical cut of the shipping. Terminal tool prevents fallback
after failure during presentation.

`tests/invariants/catalog-operations-persistida-real.test.ts` mede o produtor real,
LGPD competitor and new process with handler/BeforeSend and local HTTP receiver.
Reuses the harness SQL bridge; does not measure HTTP PostgREST. The save test,
reload and obsolete revision is at `tests/e2e/photos-in-catalog.spec.ts`.
The PR report distinguishes executed evidence and visual evidence still pending.
