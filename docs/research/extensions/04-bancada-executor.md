# Extensions executor bench

Measured on 2026-09-14, on the `experiments/extensions/runtime/` isolated bench.
**CONFIRMED:** the 14 test controls passed in Wasmtime 48.0.0, macOS ARM64,
Python 3.14.6 and Node 22.22.3. In the first round, the comparison with containers was
**blocked**: daemon did not respond to `/_ping` within two seconds on both sockets
tested locations. After the authorized recovery, the separate profile was run;
results and limits are in [report 07](07-profile-comparison-executor.md).
This does not prove CRM integration or conclude the choice of VPS deployment.

## Question and tested boundary

The test asks whether a Wasm core module can perform a synthetic capability,
without choosing the host organization or actor, and whether execution failures are contained.
The guest only receives an integer registration ID. The broker maintains organization,
actor and grants into an immutable object on the Python side and checks the record before
reading. Two synthetic records belong to different organizations; none
CRM database participates in this trial.

There is no WASI configuration, pre-open directory, socket, environment variable or
credential given to the guest. The reliable Python process reads local fixtures and
the Wasmtime library. The Node supervisor starts this process with a constant environment
containing only `PATH`, `LANG` and `PYTHONIOENCODING`, and Python in isolated mode `-I`.
The parameter `databaseUrl` of the common contract is ignored on this front.

## Reproduction

With the bench's virtual environment already prepared with `wasmtime==48.0.0` and
regular Python executable (`python -m venv --copies` on creation):

```bash
node experiments/extensions/runtime/verify.mjs
pnpm exec eslint experiments/extensions/runtime/*.mjs
node --test experiments/extensions/runtime/workspace.test.mjs
```

The first command actually runs Wasmtime, validates the contract and writes all
amostras em `.superpowers/evidence/extensoes-bancada/runtime-report.json`.
The checker **does not accept alternate directory arguments**. Root and evidence
must match the module's own worktree and its marked area
`.superpowers/evidence/extensoes-bancada`. Python is only searched for
`<evidenceDir>/venv/bin/python`. Property testing uses synthetic areas to
verify that absent venv produces `blocked` only within its own area;
external or symbolic context is declined before executing or writing.

The integration uses `runProbe({ repoRoot, evidenceDir, databaseUrl })` exported in
`experiments/extensions/runtime/probe.mjs`. Erros inesperados produzem `failed`.
`passed` covers the controls performed; the separate object
`measurements.container_comparison.status` informs `not_run`: this command does not run
o perfil Docker. `daemon_status` informa separadamente `ready` ou `blocked`. Os
Historical reports prior to this separation used `blocked` in this field;
a ping response does not prove execution or validate container limits.

## Evidence boundary correction — revision F5

**CONFIRMED on 2026-09-14:** thirteen focused tests passed, without repeating the fourteen
Wasmtime controls already accepted by review. Trusted root derives from location
from `workspace.mjs`; no parameter allows you to change it. The path provided must be
exactly the canonical area, with property conferred by `ensureOwnedWorkspace`.
Existing paths are inspected before this policy creates directories
or marker. The directories up to venv, your Python executable, the probe script,
bookmark and report cannot be symbolic links. Each new subprocess
repeats the preflight; absent venv is different from diverted venv.

The report is written in unique temp of random name, opened with
`O_EXCL | O_NOFOLLOW`, synchronized and renamed. The destination is inspected before
writing and again before replacement. The test confirmed changing the inode of the
own file, `0600` mode, full JSON and absence of temporary remaining.

The tests create two **synthetic** worktrees in an exclusive temporary directory.
The second contains a report sentinel and a fake Python that would leave a
marcador caso executado. Caminho externo, raiz alheia, marcador alheio e links
tokens were declined without changing the sentinel or creating the execution marker.
The installed API and CLI were also exercised against this synthetic target.
No actual folders or evidence from another session were used as targets.

venv policy: the interpreter inside the workbench must be regular file.
The venv of this worktree originally had the normal Python links; after
check their ownership and the known destination of the three links, they were
replaced by copies via `venv --copies`, preserving dependencies.
A smoke test using the validated path confirmed the pin 48.0.0 and the call was valid
returning 41. This choice avoids a link exception that could perform a
external venv accidentally. It does not make the interpreter independent of
Python libraries installed on the system.

**Limit:** checks refuse already diverted paths and recheck them before
of operations, but are not isolation against another malicious local process with
the same user who replaces directories between `lstat` and the following operation.
There is no `openat`/anchored directory descriptor for the entire tree nor auditing
recursive of venv packages. The Wasm guest border remains as described in the
original essay; F5 deals with ownership and accidental diversion of local evidence.

## Experimental parameters

| Resource | Limit used | Where is tax |
|---|---:|---|
| Guest execution | 100,000 units of fuel | Wasmtime Store |
| Linear memory | 131,072 bytes, one memory | Wasmtime Store |
| Instances/tables | One instance, one table, 100 elements | Wasmtime Store |
| Guest departure | 1,024 bytes accumulated per run | Broker, before copying |
| Process stdout + stderr protocol | 131,072 bytes | Supervisor Node |
| Total process period | 10,000 ms | Supervisor Node |
| Host call stuck | 750 ms after input confirmed | Supervisor Node |
| Competition | Two processes for eight tasks | Local bench queue |

Limits are trial parameters, not SLA or published product budget.
`Store.set_limits` covers linear memory, not the entire RSS of the process.
`consume_fuel` and `set_fuel` enable the guest execution limit.
These APIs were checked in the [official Python binding documentation](https://bytecodealliance.github.io/wasmtime-py/).

## Control results

| Control | Observed result |
|---|---|
| Authorized capacity | `read_record(1)` returned 41; synthetic audit preserved host organization and actor |
| Other organization | Registration 2 was rejected with `capability_denied` |
| No concession | Reading of the organization's own registration was refused |
| Filesystem | Import `wasi_snapshot_preview1::path_open` refused on instantiation |
| Network | Import `wasi_snapshot_preview1::sock_accept` refused on instantiation |
| Infinite loop | Trap due to fuel exhaustion |
| Excessive initial memory | Instantiation with three pages refused |
| Excessive growth | `memory.grow(2)` returned -1; memory continued on a page |
| Excessive output | 1,025 bytes rejected before copying |
| Cumulative output | Two 600-byte broadcasts rejected after exceeding quota |
| Exit at the limit | 1,024 bytes accepted |
| Version | Binding installed checked as 48.0.0 |
| Host stuck | `SIGKILL`, process missing and rerun returning 41 |
| Competition | Eight valid tasks, observed maximum of two active processes |

Each of the eleven Python controls ends with a new valid instance returning
41 in the same process. Locked host control uses a separate process and commits
recovery with another process. Cumulative output rejection can preserve the
600 byte prefix in internal buffer; it is not published by the bench.

The network test measures resolution of imports, without attempting actual egress. Wasm only has
of interfaces explicitly bound by the host; the test does not cover a future
granted HTTP capability, nor its target controls. The border is described
in [Wasmtime security documentation](https://docs.wasmtime.dev/security.html).

## Recorded run measurements

| Measure | Sample | Result |
|---|---:|---|
| New process: Python, import, WAT compilation, instantiation and call | 5 | Average 135.476 ms; minimum 127,088; maximum 151,700 |
| Engine + compilation + instantiation + call, after imports Python | 5 | Average 2.423 ms; minimum 2,240; maximum 2,585 |
| Hot call on the same instance, including Python broker | 50 | Average 0.026497 ms; minimum 0.023625; maximum 0.082709 |
| Eight new processes in queue with two concurrency | 8 | Total 779.062 ms; average per process 193.084 ms |
| Suite Process RSS Peak | 1 | 40,239,104 bytes |
| Individual RSS peak of competing processes | 8 | 36,372,480 to 36,962,304 bytes |
| User CPU + Suite Process System | 1 | 0.152515 s |
| Shutdown after host entry stuck | 1 | 754.245ms; configured deadline 750 ms |

New process samples, in ms: `135.214459, 129.858084, 127.088250,
133.518125, 151.700291`. The fifty hot samples and the eight competitors are
preserved in the JSON of the evidence. These are measurements from a shared machine:
fresh process does not mean cold disk cache. No percentiles were published
nor capacity projections. Peak RSS uses `getrusage`: bytes on macOS, converted
of KiB on Linux systems. Individual peaks do not represent total simultaneous peak.

The supervisor begins the specific period when he receives confirmation of entry from the
host function that sleeps indefinitely. When you win, send `SIGKILL`; only solve it later
from event `close` and checks `ESRCH` when querying the PID. It's not just a promise
abandoned due to timeout. The total term continues to protect the phase before entry.
The deviation of approximately 4 ms observed is scheduling/termination delay,
No promise of timer accuracy.

## Container comparison

In the historical round of this report, `GET /_ping` in `/var/run/docker.sock` and `~/.docker/run/docker.sock` expired in
2,006.889 and 2,003.011 ms, respectively. No containers created, no daemons
restarted and no shared services changed. Container Profile and Measurements
they were `null` in the report.

The daemon was later recovered, by explicit authorization. The separate profile uses
immutable image and inspected limits; its real round and five limits tests
passed, according to report 07. This Wasmtime command continues only
diagnosing availability of Docker. Cost comparison on VPS and broker
equivalent remain pending; the two local routes do not measure the same border.

## Consequence for architecture

**CONFIRMED:** the tested combination contains the infinite loop, attempts to
Excessive memory/output and host call stuck. The authority maintained in the broker
refuses cross access in the synthetic pool. The separate executor design and
supervised has a reproducible proof of mechanism.

**INFERRED:** controlled reuse of modules/engines can amortize initialization,
because the hot call of this fixture is much smaller than the new process. The bench
does not measure the cost of an JavaScript SDK, real JSON, remote broker, or isolation
between successive royal executions; it still doesn't justify choosing a production pool.

**PENDING:** Linux amd64 with process quotas, container equivalent comparison, load
prolonged and competition between organizations; large artifact compilation limits;
Component Model/WIT; real package validation; transport, authentication and RBAC of
CRM broker; transactional persistence and cancellation/idempotence of effects
remote. Killing the process does not undo a request already accepted by another service.
The experiment does not choose Python as the delivery language nor does it make extensions a
product ready feature.
