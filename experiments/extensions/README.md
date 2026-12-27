# Experimental extension bench

PROG-019 local instruments. Synthetic data, unique PostgreSQL, and separate CRM executors. An approved result here covers the measured mechanism; does not approve product integration, installation on VPS, Supabase/baseline, PostgreSQL 15 or Linux amd64.

## Preparation and commands

Run in the worktree containing these files, with lockfile dependencies installed, Node ≥22, and Python 3. The lifecycle uses Python's `fcntl.flock` for inter-process deletion. Native PostgreSQL needs to provide `initdb`, `pg_ctl` and `pg_controldata`; the default is `/opt/homebrew/opt/postgresql@16/bin`. For another location, set `EXTENSIONS_BENCH_PG_BIN` explicitly. This does not start Docker or search for existing databases.

```bash
node experiments/extensions/db-harness.mjs start
node experiments/extensions/db-harness.mjs status
node experiments/extensions/db-harness.mjs stop
```

`start` creates the workbench at `.superpowers/evidence/extensoes-bancada/`, chooses a free port at `127.0.0.1` and registers its identity. The port reservation is closed before PostgreSQL starts; if another process occupies it in that interval, the start fails. Never choose an existing server as a replacement. `stop` preserves all data and only operates after proving offline ownership and, if the server is active, your identity in a real connection. `status` also informs the persisted phase, which may be incomplete after interruption.

The database is called `extensions_bench`, the synthetic owner `extensions_bench_owner`. The effective address comes from `database.json`; there is no password. The cluster only supports loopback, without Unix sockets. The manager does not read `.env`, pgpass or CRM credentials. Do not use these commands on another session's folder and do not edit the bookmarks manually.

To prepare only the Wasmtime executor in the area already marked by `start`:

```bash
python3 -m venv --copies .superpowers/evidence/extensoes-bancada/venv
.superpowers/evidence/extensoes-bancada/venv/bin/python -m pip install -r experiments/extensions/requirements.txt
```

This downloads the dependency pinned to `requirements.txt`. `--copies` is necessary because the guard refuses links in the interpreter path. The runtime runner validates the owner before running this environment or writing evidence.

## Console and test via browser

```bash
node experiments/extensions/console.mjs
# Abra http://127.0.0.1:38761
pnpm exec playwright test -c experiments/extensions/playwright.config.mjs
```

The port is fixed to refuse competing consoles, without terminating the process that already occupies it. The console only accepts the three listed tests. A Python supervisor maintains the exclusion between console and CLI during the real life of the job, including if the console dies. The results and traces are in the exclusive area of the bench; failure and incomplete environment did not see success. Quit the console with Ctrl+C. This does not stop PostgreSQL, which is terminated by the `stop` command above.

Each start uses a persisted request and receipt UUID before authorizing the job. If the answer is lost, the screen informs you that confirmation is pending and consults the same receipt; resending the same ID does not execute again. Reloading recovers already saved results. It does not reconstruct a report lost due to the executor's interruption.

The CLI path is `node experiments/extensions/runner.mjs runtime` (or `events`/`state`). He shares custody of the console. Supervisor Timeout or SIGTERM terminates its own process group and confirms its completion before releasing the reservation. SIGKILL of the supervisor or abnormal exit of the runner preserves the reservation and refuses new execution. In this case, inspect the processes and reserve the area before any manual recovery; do not delete the lock file to force an execution, nor kill PIDs file reads without confirming their identity. The bench does not make this uncertain recovery automatically.

Browser proof validates the identity of the worktree before submitting mutations. The missing environment scenario temporarily moves the exclusive venv and restores it to `finally`; do not run another Wasmtime test simultaneously via CLI during this journey. The next successful run verifies recovery. The bench suite uses its own configuration and is outside the Vitest of the product.

The Docker profile uses its own commands and journals, described in [report 07](../../docs/research/extensions/07-profile-comparison-executor.md). It is not triggered by the three buttons or the supervisor's guard above. Run it separately, without competition with other measurements. Wasmtime assay diagnostics distinguishes profile execution Docker availability: `container_comparison.status=not_run` means that report did not run containers, even when `daemon_status=ready`.

## Recovery and property

`owner.json` identifies the worktree. `cluster.json` records creation, path, directory identity (device/inode), port, PostgreSQL identifier and configuration hashes. It is written by atomic swap with `fsync`; the intention to create/start becomes durable before the operation. `database.json` only publishes the context after creating the database and installing the attestation.

Fases: `created` → `initialized` → `start_requested` → `server_started` → `database_created` → `ready`; closure uses `stop_requested` → `stopped`. The process state is measured again, without relying solely on the phase name. The lifecycle lock is released by the OS when the supervisor dies; a second concurrent command fails with `Lifecycle ocupado`, without contending for the files.

After an interruption, repeat `status` and then `start` to complete or `stop` to end. Both work when the server has started or the database has been created, but `database.json` does not exist yet. After `initdb` is complete, a `created` record can only be resumed in the same directory originally created, before any start; the identifier is read offline and persisted. If `initdb` left partial files without usable control, the command preserves the files and refuses to start. This situation requires manual inspection of the area itself; the manager does not automatically delete a partial cluster.

A non-empty `postgres/` without creation record is rejected, even with `owner.json` and `PG_VERSION`. Replaced directory, links, external tablespace, modified configuration, and divergent offline identity are also rejected before starting. Configurations that load files, execute external libraries/commands, or redirect data/authentication are not supported.

The only migration of legacy metadata is explicit and requires that the old workbench is alive, has `database.json` and has a previously known identifier:

```bash
node experiments/extensions/db-harness.mjs upgrade IDENTIFICADOR_PREVIAMENTE_REGISTRADO
```

The command compares the argument with the previous record, with `pg_controldata` offline, and with the actual connection, in addition to the/settings directory. Only then do you record the new marker and install the attestation; does not restart the service. It is not suitable for adopting an unknown cluster or recovering a legacy installation without trusted registration.

## Evidence connection contract

```js
import { connectBenchDatabase, readContext } from './common.mjs';
const context = await readContext(repoRoot);
const client = await connectBenchDatabase(context); // já conectado e atestado
try {
  await client.query('select 1');
} finally {
  await client.end();
}
```

Every physical connection, including workers, must come from this factory. Do not create `pg.Client` or `pg.Pool` directly in the tests. `assertBenchDatabase` continues to be available as a diagnostic; does not replace the factory in connections that execute SQL.

The factory sets host, port, database, role, encoding, SSL, startup options and other relevant driver fields. The password callback throws at any authentication challenge: neither `PGPASSWORD` nor pgpass can be sent to a reused port. Empty values alone would not protect against driver fallback. The connection is returned only after checking database, `session_user`, `current_user`, directory and identifier on the same socket. The consumer can configure `search_path` and timeouts after receiving it and needs to close it.

`{ user: 'bench_state_tenant_a' }` and `{ user: 'bench_state_tenant_b' }` connect as real roles, preserving RLS and `session_user`; do not use `SET ROLE`. In this synthetic basis, `bench_identity.attest()` is a function `SECURITY DEFINER` with `search_path=pg_catalog`, without parameters or access to assay data. It only returns directory/identifier for the three admitted logins. Use/execution of this function is public to allow roles created after bootstrap, but creation in schema and direct execution of `pg_control_system()` are revoked. No table privileges or RLS bypass are granted.

Attestation protects against accidental misdestination and port reuse between connections. It is not cryptographic authentication from a hostile server capable of forging the protocol/responses, nor is it isolation against someone with the same operating system user and write access to the files.

## Focused evidence from the base

```bash
node --test experiments/extensions/common.test.mjs experiments/extensions/db-harness.test.mjs
pnpm exec eslint experiments/extensions/common.mjs experiments/extensions/common.test.mjs experiments/extensions/db-harness.mjs experiments/extensions/db-harness.test.mjs
```

Protocol proofs use only synthetic sentinels: the insecure control needs to transmit the sentinel and the secure factory needs to refuse without password packet. Lifecycle tests create their own clusters under `extensoes-bancada/lifecycle-tests/`, stop their supervisors with SIGKILL after initdb/start/bank creation and check refusal, resumption and termination. They do not stop the main bench cluster. Test resources are only deleted after confirming their closure; Cleanup failure preserves files for inspection.

These tests require the native PostgreSQL noted above and Python with `fcntl` (macOS/Linux). They do not simulate power loss, disk failure, interruption in the middle of all `initdb` internal writes, nor do they replace product tests.
