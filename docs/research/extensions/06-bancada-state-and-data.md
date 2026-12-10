# State, data and authority bench

**CONFIRMED on local bench, 14/Sep/2026:** `experiments/extensions/state/probe.mjs`'s five scenarios passed on native PostgreSQL **16.10**, macOS ARM64, Node **22.22.3**. The trial uses SQL and real connections in a unique cluster. It does not change the CRM, does not publish schema and does not demonstrate its installation or usage journey.

The return is `runProbe({ databaseUrl, repoRoot, evidenceDir })`, in the PROG-019 contract. `status: passed` covers the checks below. The limitations continue to be present in the JSON consumed by the bench console.

## Method and results

| Verification | Control and observed result | Consequence for architecture |
|---|---|---|
| `non_owner_rls` | Two authenticated connections with different roles, no superuser, no BYPASSRLS and no table ownership. A does not read B; insert cross-tenant receives `42501`; update cross-tenant affects zero rows. Direct writing of activation, grant and effect gets `42501`. Forging an organization variable does not change the identity. | Capacity gate guarding needs to be accompanied by grants/RLS. Belonging to the organization does not grant administration of the extension. |
| `old_job_schema` | Typed data and job v1 persisted before adding `label`. Written by contracts v1 and v2 and read by the two projections preserve the three records. Negative monetary value is refused by the database. Renaming `amount_cents` to `amount_minor` fails with job pending and also suspended. The actual delivery `deliver_job` consumes the persisted payload from job v1, produces the declared value, and completes the job at `done` in the same call; only then does the change pass and preserve 250. New admissions/writes v1 are refused; a v3 job is admitted and delivered in the new schema. | Compatibility needs to refer to retained work and be the same across intake, writing and delivery. Suspending without resolving the job's destination does not authorize a breach of contract. |
| `deactivation_race` | Vulnerable control checks activation and writes after another connection deactivates. In the protected version, `pg_stat_activity` shows real wait `Lock/transactionid`. Expiring deactivation prevents writing; The effect that expires remains recorded. B continues to operate and the revoked concession also ceases to take effect. | Early check leaves TOCTOU. Activation/grant change and local effect need to share the same transactional boundary. |
| `privacy_after_removal` | A valid job delivered by `deliver_job` changes the subject's name and ends in `done`. Afterwards, the executable fixture is physically removed and a new connection reads/exports and anonymizes it per the host contract. Inventory covers typed fields, additive fields and payloads in jobs, outbox, receipts, invocations and results. Repeating anonymization does not advance the review again. Later delivery with old payload receives `privacy_revision_stale`; B and historical timestamp remain the same. Replay is sequential, without delivery/erase run rehearsal. | Data contracts and their handlers need to survive the package, track field evolution and prevent reintroduction by old work. Positive control avoids approving a function that always refuses. |
| `resumable_operation` | Effect and step are committed; the connection closes before termination. Another connection finds `effect_committed`, checks the effect and finishes. Repetition leaves a single effect, step `complete` and next step `none`. Schema remains in v3. | Persistent receipt and post-condition guide resumption. Changing the code or resuming the operation does not restore the database. |

Duration measurements are `state-report.json`; The baseline run after proofreading took **198 ms**, and that number is the duration of a synthetic run, with no SLA or scaling value.

### The race was sabotaged

The `FOR UPDATE` of `apply_effect` has been temporarily removed from the fixture. The result changed to `failed` in `deactivation_race`, with `A segunda conexão não esperou o lock esperado`. The fixture was restored and the five scenarios passed again. Evidence: `state-mutation-no-lock.json`.

Vulnerable control deliberately utilizes the bench privileged writer after an outdated reading. It represents an incorrect host implementation. The protected function is called by a non-owning connection and queries `session_user` in a table of identities that these roles cannot change.

### The review exposed an incomplete proof and it was corrected

The first version of the workbench wrote the drain effect directly and marked the job as `done` by the administrator. The R1 review found that the actual delivery function still required strict equality between contract and schema, contradicting additive evolution. This first proof did not support the claim of executability of the old job.

The corrected version centralizes the policy and delivers the job persisted by `deliver_job`. Temporarily reintroducing the old equality produced `failed` into `old_job_schema`, with `P0001 contract_incompatible`; restoring the policy made all five scenarios pass. Evidence: `state-mutation-strict-contract.json` and `state-review-fixes-report.json`.

The R2 improvement added positive delivery before erase. Sabotaging the `subject_name` branch to always return `privacy_revision_stale` produced `failed` into `privacy_after_removal`. Restoring the implementation returned five positive checks. Evidence: `state-mutation-always-private.json`. This covers the gap of a function that only refuses; does not add race proof between delivery and anonymization.

## Persisted contracts

`fixture.sql` creates only `bench_state`, with activation/grant by organization, synthetic subjects, typed records, jobs, inventory, copies, operations and effects. `rls_canary` is a control table with allowed DML and RLS, used to separate refusal due to policy from refusal due to lack of grant. It is not a product entity.

`additive.sql` adds `label` and adds it to the personal inventory. The durable handler admits both the absence of this column in the initial contract and its presence after evolution. `contract_compatible` centralizes the matrix: contract v1 in schema 1/2, v2 in schema 2, v3 in schema 3. Writing, intake, and delivery query this function. `incompatible.sql` holds the same installation line that job admission uses: incompatible change requires absence of old pending/suspended jobs. The trial records the explicit next step when suspending and resuming actual delivery under the old contract before renaming. The administrator does not mark the job as completed: the delivery persists and `done`.

Jobs have explicit types `record` and `subject_name`. The first delivers a record typed by the corresponding contract; the second changes the synthetic name. Both use the same delivery function and compatibility policy. The effect uses the persisted payload, while the copy presented by the call needs to match it. After erase, the revision guard takes precedence and refuses the old copy before any writing.

Host functions are `security definer`, with `search_path` closed, qualified tables, and explicit resolved organization filter of `session_user`. Role access is revoked from `PUBLIC`. The two synthetic roles only receive the functions and accesses defined in the fixture. This way of mapping connections by tenant is **testing instrument**, not a CRM authentication proposal.

The privacy essay maintains a durable marker of anonymization and its review. Before anonymizing, a valid delivery via the same route actually changes the subject's name; then, the old delivery keeps a previous synthetic payload in memory and is rejected. The guard consults the current state of the subject under lock before writing, but the essay **does not measure concurrency delivery/erase**: it measures positive control and sequential refusal. Export includes nested payload copies and preserves non-personal historical data. The review does not increase when repeating the same anonymization.

## Reproduction

Prepare the exclusive cluster with the general bench commands. `readContext` reads your local marker; no `.env` is opened. Every physical connection is opened by `connectBenchDatabase`, which confirms the identity of the cluster, database, user and physical directory in the socket itself before handing it over to the test. The factory refuses password authentication and configures the connection explicitly, without inheriting credentials or redirects from the environment. Just pointing to a local port is not enough. The A/B connections remain authenticated as their real roles, preserving `session_user` for the RLS proof.

At the root of the worktree:

```bash
node --input-type=module - <<'NODE'
import { runProbe } from './experiments/extensions/state/probe.mjs';
import { readContext, writeJsonAtomic } from './experiments/extensions/common.mjs';
const context = await readContext(process.cwd());
const result = await runProbe(context);
await writeJsonAtomic(context.evidenceDir + '/state-report.json', result);
process.stdout.write(JSON.stringify(result, null, 2) + '\n');
if (result.status !== 'passed') process.exitCode = 1;
NODE

node --check experiments/extensions/state/probe.mjs
pnpm exec eslint experiments/extensions/state/probe.mjs
```

Local artifacts at `.superpowers/evidence/extensoes-bancada/`: `state-report.json`, `state-redacted-export.json`, `state-mutation-no-lock.json`, `state-mutation-strict-contract.json`, `state-mutation-always-private.json`, and `state-review-fixes-report.json`. Only synthetic data is generated. The removal exclusively affects the file created in a `state-executable-*` subdirectory of this directory. Reports should not be confused with customer data or logs.

Each execution serializes this front with advisory lock and recreates only `bench_state`; does not delete `public`, does not restart the database and does not stop the cluster shared with the event front. The `bench_state_tenant_a/b` roles remain for re-execution. Lack of infrastructure returns `blocked`; check failure after preparing bench returns `failed`.

## Limits and technical decision

**Not measured:** complete CRM baseline; floor PostgreSQL 15/Supabase; PostgREST/RPC HTTP; real authentication/RBAC; Administration UI or Central; real package versioned with digest; actual CRM update after uninstallation; catalog/registration turned off; external storage, backups/restore, term retention or automatic field inventory. No `test:db` or E2E of the product is replaced by this assay.

The essay writings are local to the database. It **doesn't** prove atomicity between commit and external push, credential revocation on a remote provider, or recovery from uncertain external response. The measured interruption is the closure of connections between already durable stages; does not simulate machine shutdown, WAL recovery, or disk disaster.

The inventory is revised and explicit. There is no guarantee about unknown copies, personal content in fields that a package omitted, dumps, or external processes. This coverage requires data profiling and packet admission. The fixture does not grant free SQL to an extension.

**INFERRED from the results:** the approved architecture is viable for a first typed data profile with host handlers. The activation serialization unit can be organization/extension and job admission needs to share the incompatible evolution lock. The final decision on independent schema remains dependent on verifiable runner, backup/restore and product integration; this bench does not deliver them.

## Sistema Vivo at this stage

The input is the unique context passed to `runProbe`; the output is the structured report consumed by the experimental console. The concrete records are `operations`, `jobs`, `effects` and the evidence JSON. The port/screen is the responsibility of integrating the console into the PROG-019; no CRM route has been created on this front. Suspended jobs have a next step, interrupted operations have a verifiable step and result `failed/blocked` guides correction and new execution. The AI↔human continuity, navigation and CRM runtime map do not apply to the fixture; requirements for future delivery of the product remain. The experimental edges are **console → runProbe → PostgreSQL → report → console**.
