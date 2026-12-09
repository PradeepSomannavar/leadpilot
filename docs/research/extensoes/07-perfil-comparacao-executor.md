# Reproducible benchmark profile with container

**Status on 2026-09-14: real round of fifteen containers approved and five tests
approved enforcement targets, on the Linux arm64 profile.** The initial block
was resolved by the principal after user authorization to retrieve Docker.
The still image was downloaded and checked; own resources were removed and their
absence requeried in the API. These results replace the initial condition of
comparison not performed. The Wasmtime result of [report 04](04-bancada-executor.md)
remains separate: differences in workload, supervision and VM prevent choosing
executor by direct comparison of these times. No product choices were made.

## What will be compared

The profile measures a Node 22 fixture in a Linux container, using the same operation
synthetic functional of the Wasm bench: record 1 belongs to organization A and returns
41; record 2 belongs to B and is rejected; Absent grant is also refused.
Organization and actor are fixture constants, not record input fields.

**Equivalence is functional, not security boundary.** In Wasm, the module
imports an external Python broker function into the guest. Here, a Node closure simulates
this reading in the same process as the revised fixture. She doesn't protect authority
of a real broker against a hostile JavaScript extension. Proof of authorization
of the CRM remains pending in both profiles.

Node inside the container has APIs operating system, can read files from the
image and features loopback. Read-only prevents writing to rootfs, not reading.
Profile does not use `node:vm`, Permission Model, or other layer claiming
isolate hostile code within Node. Networkless operation of the workload avoids
transfer data/credentials and makes this round small; does not measure the future door
of capabilities via real transport. The [official network documentation `none`](https://docs.docker.com/engine/network/drivers/none/)
explains the presence of the loopback device.

## Fixed and verifiable image

Source: official image `docker.io/library/node`, identified from the tag
`22.22.3-bookworm-slim` on 2026-09-14. The tag serves as readable provenance;
**the runner does pull/create by digesting the platform manifest**, never by tag
mobile. Upstream maintenance is presented on the [official Node image page](https://hub.docker.com/_/node).

| Artifact | Digest SHA-256 |
|---|---|
| OCI Index | `e21fc383b50d5347dc7a9f1cae45b8f4e2f0d39f7ade28e4eef7d2934522b752` |
| Linux amd64 | `16d364eebf6b62da439dc993d9b80940c78b0ca38438452f011ab9a25c752644` |
| Linux arm64/v8 | `111d09056e51bb52d1bfca06a3e73476d6022b156dc4c36c5379503cd307660b` |

```bash
node experiments/extensions/runtime/container/verify-image.mjs
```

The command only queries metadata over HTTPS in the official Registry, with token
anonymous and public reading scope that is not printed. Check the byte hash
of the index, the digest header, and the two child manifests. Does not use daemon,
local Docker credentials or layer downloads. Observed result:
`status=verified`, `downloaded_layers=0`, `local_docker_used=false`.

Digest fixes the bytes; It is not a report of the absence of vulnerabilities. Update the
image is an explicit change of profile and invalidates direct comparison with a
previous round. The bench does not republish the image upstream.

## Profile requested and checked before start

| Resource | Experimental setup |
|---|---|
| CPU | `NanoCpus=500000000`: 0,5 CPU |
| Memory | 134,217,728 bytes: 128 MiB |
| Memory + swap | 128 MiB, same as memory; no additional swap budget |
| Processos/threads | `PidsLimit=32` |
| User/group | UID/GID `65534:65534` |
| Rootfs | Read-only |
| Temporary writing | `/tmp` in 8 MiB tmpfs, `noexec,nosuid,nodev`, mode 1777 |
| Network | `none`, no ports published |
| Capacidades Linux | Remover `ALL`, nenhuma adicionada |
| Privileges | `Privileged=false`, `no-new-privileges:true` |
| Devices/bind mounts/volumes | None requested; inspection refuses mounts other than tmpfs |
| Entrypoint | `/usr/local/bin/node`, no intermediate shell |
| Heap V8 | `--max-old-space-size=32`; does not override the container's memory quota |
| Code entry | Revised static string in argv; without bind mount from worktree |
| Declared environment | Fixed PATH, LANG=C, HOME=/tmp, empty NODE_OPTIONS |
| Logs in the daemon | Driver `local`, a file up to 1 MiB, `compress=false` |
| Workload response | Up to 64 KiB at the receiver; stdout/stderr frames decoded and validated |
| Automatic restart | Off |
| Competition | Two containers in the eight competing tasks |

The code checks `inspect` before the first start of each container. The divergence
in quota, user, input, security, logs or mount options fails the test and allows cleaning
only the own resource already created. Default daemon profiles such as seccomp and
namespaces not configured by the runner remain dependent on their version and
environment; the effective `HostConfig` is preserved in the evidence and needs to be examined
in actual execution. Profile does not request privileged mode or share PID/IPC
or host network.

Properties are sent in JSON by
[Engine API 1.45, whose specification can also be downloaded](https://docs.docker.com/reference/api/engine/version/v1.45/).
The runner requires a Linux daemon that accepts this version of the API. Uses local Unix socket
diretamente: does not run the Docker CLI, does not read `config.json`, contexts or `.env`,
does not query `DOCKER_HOST` and does not send process credentials. The container receives
only the declared environment and non-secret defaults of the fixed image, without variables
or operator files.

## Reproducible execution

The commands below are optional and separate. The first is diagnostic only;
the second downloads the still image; the third runs the samples. The runner does not
restarts Docker nor attempts to repair the environment. DEC-005 remains a decision
separate operational; the recovery of this session was authorized and made by the principal.

```bash
# Sempre termina com prazo; nenhum pull/create/start.
node experiments/extensions/runtime/container/runner.mjs --check

# Somente quando o preflight estiver ready: baixar a imagem upstream fixada.
node experiments/extensions/runtime/container/runner.mjs --pull

# Exige imagem local conferida; nunca baixa implicitamente.
node experiments/extensions/runtime/container/runner.mjs --run

# Cinco provas sequenciais, mesmas quotas; não repete as amostras de desempenho.
node experiments/extensions/runtime/container/quotas.mjs
```

With no argument, the mode is `--check`. The two known sockets are tried in order
`/var/run/docker.sock` and `~/.docker/run/docker.sock`. Each preflight request
has a two-second limit. Unavailability ends with JSON `status=blocked`,
`measurements=null` and the reason, **before any mutation Docker**. That was
executed before environment recovery and also tested for run/pull modes against API
synthetic unavailable. The `ready` check/pull mode does not mean an approved comparison.

With an available API, the runner chooses the native architecture declared by the daemon;
does not force amd64 emulation on an ARM daemon. Local image needs to have digest,
expected architecture and OS. The Node/architecture/UID version returned by the workload
is checked again. Missing image generates `blocked` and asks for pull mode explicitly.

## Sample sequence and time setting

1. Five sequential new containers run the valid workload. Each measures
fifty hot calls on the same Node instance.
2. A container runs infinite loop. After `LOOP_ENTERED`, the wait has a period of
1,500ms; the supervisor sends SIGKILL to its own ID and confirms completion, exit 137
and absence of OOM. This measures guest Node termination, **not** the same case as
Python host function crashed from Wasm workbench.
3. A new valid container confirms recovery with return 41.
4. Eight new containers run with maximum concurrency two.
5. Every container is removed by ID, after checking ownership. Just one
round with clearing completed can receive `passed`.

There are fifteen short containers per round, with no resident service. The downloaded image
stays in the cache; the runner does not delete images or volumes. The measurement
`create_start_wait_ms` includes create/start/wait, inspections and journal persistence;
does not include pull and is not pure Node startup cost. The concurrent duration
includes the complete cycle, including result reading and cleanup. Hot calls
use `performance.now()` inside Node; RSS/CPU come from `process.resourceUsage()`.
These values do not include the entire cost of the daemon, containers, or VM.

Individual samples are preserved: five cycle times, 5 × 50 calls
hot, eight competing results, closure and recovery. Unexpected failure
fails and does not publish measurements as a completed comparison. The results of
performance are presented below with these limits of interpretation.

## Actual execution and measurements

Ambiente: Node supervisor v22.22.3 on darwin-arm64; DockerDesktop 4.43.2
confirmed by the principal; Engine 28.3.2, announced API 1.51/minimum 1.24,
kernel `6.10.14-linuxkit`, arm64 daemon. The runner used the 1.45 compatible API.
Local image and execution reference:
`sha256:111d09056e51bb52d1bfca06a3e73476d6022b156dc4c36c5379503cd307660b`.
The Node inside the container confirmed v22.22.3, Linux, arm64 and UID 65534.

The approved round is `dfd2a563-5927-4a4e-bf81-c84ef57e057e`. Your journal is in
`.superpowers/evidence/extensoes-bancada/container-dfd2a563-5927-4a4e-bf81-c84ef57e057e.json`,
with raw samples, IDs of the fifteen features, limits and effective HostConfig.

| Measure | Sample | Actual result |
|---|---:|---|
| Instrumented cycle create/start/wait | 5 new containers | Average 2,565.994 ms; minimum 1,472.301; maximum 3,440.025 |
| Closure Node Hot Read | 5 × 50 calls | Average 0.000645 ms; minimum 0.000292; maximum 0.010209 |
| Concurrent execution, two-worker queue | 8 containers | Total 15,799.870 ms, including lifecycle and cleanup |
| Loop closure after entry confirmation | 1 | 2,030.232 ms; includes configured wait of 1500 ms + inspection/kill/wait |
| Valid cycle after loop | 1 | 1,825.262ms; value 41, two refusals expected |
| Pico RSS from the Node process | 14 valid processes | 41,320,448 to 42,958,848 bytes |
| Node process CPU, user + system | 14 valid processes | 107,275 to 307,210 μs |

The five cycles, in ms: `3252.959083, 1472.301166, 2195.077708,
2469.605875, 3440.025208`. Concurrent queue data and all hot calls
stay in the journal. The approved measurement was not repeated later to improve numbers.

In the previous Wasmtime, five new processes averaged 135.476 ms and fifty
hot calls 0.026497 ms. **These paths measure different things:** the cycle
of container includes API, inspections and journal fsync, while the former measures spawn
Python; the Node closure avoids the Wasm/FFI/broker Python transition. Additionally, a wheel
on the Linux VM and the other natively on macOS. Therefore, these values do not support
a benefit ratio, VPS capacity, or isolation equivalence.

### Real crash fixed before round passed

Two initial attempts failed to start the only container created and removed it.
The cause returned by the Engine was `compression cannot be enabled when max file count is 1`.
The local driver compresses by default; the profile now declares `compress=false`, keeping
a file and a ceiling of 1 MiB, and the gate checks this option in inspect. The option is
documented by [official local log driver](https://docs.docker.com/engine/logging/drivers/local/).
The driven test failed before the fix and passed after; no isolation quota
was relaxed. The client now retains operation/status and limited JSON message
of the API error, instead of just `HTTP 500`.

## Targeted enforcement evidence

Round `f6826250-51ec-4b71-af8e-1a496bedcb2b`, in the journal
`container-f6826250-51ec-4b71-af8e-1a496bedcb2b.json`: five sequential containers,
same image and same HostConfig as the approved round. The tests verify this equality.
These are engine results, without new performance samples.

| Proof | Real evidence and positive control | What was not confused with success |
|---|---|---|
| Rootfs read-only | Write/read to `/tmp` worked; creation at `/var/tmp` returned `EROFS` | `EACCES`, lack of directory or control failure do not approve |
| Network `none` | TCP server and client in loopback exchanged synthetic data; connection to `192.0.2.1:443` returned `ENETUNREACH` | Timeout, lack of DNS or broken loopback do not approve |
| Memory in cgroup | `memory.max=134217728`; external buffers filled above budget ended with `OOMKilled=true` and exit 137 | V8 heap error, other signal or different cgroup does not approve |
| Processes/threads in cgroup | 25 `/bin/sleep` started; next attempt returned `EAGAIN` with `pids.current=pids.max=32`; children's cleanup reduced to 7 | `ENOENT`, `ENOMEM`, no positive spawn or error before reaching 32 disapprove |
| Output on reader | Process exit 0/no OOM produced 65,538 bytes; 65,536 reader declined | Truncated frame, process error or OOM do not approve |

Memory proof uses `Buffer.alloc` padded, held in array, off V8 heap
32 MiB; it confirms the aggregate cgroup quota, without asserting the exact byte of the last
successful allocation. PIDs include Node threads: 32 does not mean 32 children.
Proof of exit is **reader limit after execution**; the 65,538 bytes reach the
daemon before refusal. The 1 MiB log driver rollover was not stressed.
The network tests the indicated external route and loopback control, without generalizing to
egress concedido a um broker futuro.

CPU 0.5, 8 MiB tmpfs, capabilities and no-new-privileges were requested and
inspected; This test did not saturate CPU/tmpfs or attempt privilege escalation.
The five final states and results of each control are preserved in the journal.

### Own resources after execution

A read-only audit was carried out for **each exact ID** and restricted listing for the three
Complete labels for each round. They returned 404 for the 15 IDs of the benchmark, the
two IDs of logger attempts and the five IDs of quotas; the four queries
filtered returned zero containers. Evidence:
`container-<UUID>-cleanup-audit.json` in the same unique directory. In total,
22 own resources were created/removed; no extraneous containers were removed
or used as a target. The still image remains in the cache, as per protocol.

## Property, deadlines and recovery

Nome: `extbench-<UUID-da-rodada>-<índice>`. Labels declare purpose,
Worktree root SHA-256 and UUID. The journal is
`.superpowers/evidence/extensoes-bancada/container-<UUID>.json`; sua raiz/propriedade
is validated by the same F5 policy. The recording is atomic and serialized in the runner.
Planned name is persisted before create, ID right after, followed by phases
created/started/finished/removed ou cleanup_pending.

Each cleanup operation checks **ID + name + labels**. Name collision is not
adopted. In create with uncertain result, only the random name of this round can
be consulted, and the same validation is required before taking action. DELETE uses
`force=false&v=false`; a still-running container must first receive
SIGKILL and confirm completion. No global listing, prune, reset, removal by
substring or interrupt of foreign container is part of the protocol.

Prazos: preflight 2 s, normal request 5 s, valid workload 10 s, loop after
input 1.5 s, explicit pull 60 s. If the daemon stops responding, terminate a
HTTP request does not prove that the container died: the round fails and the cleanup remains
pending in the journal. After the **same own resource** is again
achievable, the restricted resumption is:

```bash
node experiments/extensions/runtime/container/runner.mjs --cleanup UUID-DA-RODADA
```

The argument only accepts UUID. The journal must belong to the current root, and each resource
is refilled before kill/remove. A crash or create accepted long after the timeout
may require repeating cleanup when daemon stabilizes; no HTTP deadline makes
an atomically cancelable infrastructure operation. No loss was simulated
of power or prolonged suspension of the VM.

**Correction C1 from review:** `404` from a creation without confirmed ID means
provisional absence, not complete removal. The input remains `cleanup_pending`
with explicit reason, and each `--cleanup UUID` returns to consulting only the name
own. When the resource appears, the runner validates name/labels/ID before acting.
A previously known ID `404` can terminate the cleanup of that ID. Journals
old ones that recorded `removed` without ID are reopened as pending automatically;
entries `removed` with ID remain terminal. There is no deadline that converts absence
provisional in certainty: if create never materializes, the pending issue remains
honest until there is additional confirmation, which this protocol does not yet offer.

## Check already performed

```bash
node --test experiments/extensions/runtime/container/profile.test.mjs
node --test experiments/extensions/runtime/container/quotas.test.mjs
pnpm exec eslint experiments/extensions/runtime/container/*.mjs
node experiments/extensions/runtime/container/verify-image.mjs
node experiments/extensions/runtime/container/runner.mjs --check
```

Resultados: twelve profile tests and seven quota tests passed, ESLint no exit,
Verified digests, real round and real quotas approved after recovery from Docker.
Profile tests cover profile assembly,
API unavailable without mutation, full synthetic cycle of fifteen containers,
quota divergence, refusal of other people's labels, name collision, log frames and
invalid payloads. A hanging synthetic HTTP socket proved the actual timeout of the
customer. The functional fixture also ran on local Node with a minimal environment;
this does not prove any quota/isolation Docker.

C1's causal test failed before correction (`removed` instead of
`cleanup_pending`) and passed after: create expires, two inspections return 404,
the journal is serialized/reopened, the container appears and only then is it cleaned
own. An alien sentry continues to run. Another case makes a
resource of extraneous labels under the expected name and confirms that no mutation occurs.
The third preserves the termination for confirmed ID and the resumption of the legacy journal.
These tests used exclusively synthetic API, without new access to the real Docker.

## Evidence still needed

- Saturate CPU quota and tmpfs capacity; try privilege escalation
and stress log rotation, without promoting inspection fields to prove these cases.
- Test actual connection loss after create/start and resumed by the journal without
touch another container. The loop terminated by kill was real; Late creation C1 was synthetic.
- Measure resident/idle cost, VM/daemon, competition between organizations and
interference in the CRM serving, with prolonged load and comparable profiles.
- Retry both executors on Linux amd64 equivalent to VPS. The result of
Native Wasmtime on macOS ARM versus Node Linux on VM does not allow extrapolation.
- Replace the synthetic closure with an external broker with trusted authority and
equivalent transports, and then prove integration into the actual CRM/package.

The artifact now has restricted empirical profiling and five proofs of
enforcement. The VPS equivalent comparison, the real broker and the complete criteria
of admission of PROG-017 executor remain pending.
