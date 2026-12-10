# Extensions — investigation 3: what can impact sustainability

**Date:** 09/14/2026. **Base examined:** `main` in `25edc35b05c8d522e2bfe313863e6003f47b8f56`. **Status:** research and proposal; no executor, installer or marketplace was implemented or validated on screen in this investigation.

`CONFIRMADO` identifies examined code or primary documentation; `INFERIDO` identifies consequences of these facts; `PROPOSTO` identifies design to be validated. External sources were consulted on 09/14/2026; Pages without an explicit editorial date are living references, not version commitments.

## Recommended result

**PROPOSED:** build a capabilities contract independent of the executor. Start with declarative contributions and official delimited modules; prove isolated functions before accepting external code; Reserve containerized applications for needs that truly require persistent processes, native libraries, or proprietary protocols. Do not make each extension equivalent to a permanently connected service.

The protocol defines commands, events, permissions and responses. The executor defines where the code runs and its limits. HTTP, RPC or MCP do not provide isolation by themselves. This separation allows the executor to be changed while maintaining the public contract, without forcing the nucleus to know the implementation of each niche.

The shared catalog addresses discovery, distribution, and reputation. The operation already installed belongs to the VPS. Catalog, community identity or metrics failure cannot prevent local service.

## Three viable paths, with different costs

| Approach | Advantage | Limit and cost | Recommended paper |
|---|---|---|---|
| Native modules in the CRM release | Reuse current components and services; installation follows the existing kit | Share process and dependencies; correction requires CRM release; deactivation does not remove image code | Transition and official capabilities requiring deep integration |
| Declarative packages + isolated functions | coherent UI; small files; functions can run on demand; independent version possible | Screen contract may become poor or become excessive language; sandbox, data and tools require real implementation | Main path to prove for common specializations |
| Isolated applications/containers | Own dependencies and version cycles; accommodate persistent operations | More RAM, disk, connections, updates, backups and supervision; isolation depends on configuration | Additional profile for cases exceeding the previous one |

**INFERRED:** no path alone satisfies every imaginable extension. A catalog can distribute all three, leaving the profile explicit and preserving the installation experience. The first version must implement only proven profiles, with errors understandable to others; an abstract interface does not prove support.

## UI and execution: boundaries that cannot be confused

**CONFIRMED:** [next.config.ts](../../../next.config.ts) uses `standalone` on self-host; [Dockerfile](../../../Dockerfile) copies the compiled result and assets. The configuration file records actual failures of native dependencies that the trace did not include. The Next documentation confirms the selection of files during the build. [Next: output](https://nextjs.org/docs/app/api-reference/config/next-config-js/output).

The current Next also documents `turbopackIgnore`/`webpackIgnore` for imports at runtime and `turbopackOptional` for modules missing in the build. Therefore, stating that dynamic import is impossible would be incorrect. **INFERRED:** this does not automatically deliver new routes, Server Actions, or RSC/React component integration in the compiled shell; it also doesn't isolate code. `node_modules/next/dist/docs/`'s local guides were consulted in the main checkout because this worktree has no dependencies installed. [Next: lazy loading](https://nextjs.org/docs/app/guides/lazy-loading).

**PROPOSED:** first, screens composed of versioned host components and actions, without global CSS or free access to the DOM. Avoid building a language that tries to represent any application: when pilots exceed this contract, evaluate isolated external UI, with restricted origin and message exchange, self-authentication and navigation limits. An iframe requires accessibility, height, focus, downloads and session work; it's not enough to visually fit it in.

**CONFIRMED:** VS Code protects your visual evolution by preventing direct access to the DOM and offering contribution points; Grafana runs backends in subprocesses and negotiates protocol versions. They are border references, not architectures ready to copy. [VS Code: capabilities](https://code.visualstudio.com/api/extension-capabilities/overview), [Grafana: backend](https://grafana.com/developers/plugin-tools/key-concepts/backend-plugins), [Grafana: protocol](https://grafana.com/developers/plugin-tools/key-concepts/backend-plugins/plugin-protocol).

**CONFIRMED:** Node 22 states that `--permission` does not protect against malicious code. `node:vm` is not a security mechanism; `node:wasi` also warns against using it for untrusted code. Signature, TypeScript and revision do not change these properties. [Node: permissions](https://nodejs.org/docs/latest-v22.x/api/permissions.html), [Node: vm](https://nodejs.org/api/vm.html), [Node 22: WASI](https://nodejs.org/download/release/latest-v22.x/docs/api/wasi.html).

**PROPOSED:** short functions can be candidates for WASM in a supervised executor, without implicit CRM, filesystem or network credentials. Wasmtime documents isolation, filesystem capabilities, and interruption by fuel or times; Extism offers manifest with limits and host-provided roles. This indicates technical feasibility, it does not prove economy or safety of the combination we adopt. Implementations/SDKs have differences; do not transfer Wasmtime warranties to any JavaScript library with “WASM” in the name. [Wasmtime: security](https://docs.wasmtime.dev/security.html), [interrupt](https://docs.wasmtime.dev/examples-interrupting-wasm.html), [Extism: manifest](https://extism.org/docs/concepts/manifest/), [host functions](https://extism.org/docs/concepts/host-functions/).

The supervisor will need to limit compilation, memory, duration, input/output size, and concurrency. WASM Fuel does not automatically throttle a host-supplied HTTP call. External calls require a deadline and cancellation; Effects already sent need reconciliation. Module pools/cache cannot reuse state from one organization in another.

For applications, propose an unprivileged container, without Docker socket, without a complete CRM environment and without an administrative connection to the bank. Network only for authorized capabilities and destinations intermediary. Installing container is the job of a narrow supervisor; granting Docker general control of the web process would extend its authority. Containers share kernel and need hardening and updates. [Docker: security](https://docs.docker.com/engine/security/).

## Compatibility has more than one version

**PROPOSED:** separately register package version, manifest format, public API capabilities, UI representation, executor/ABI and data schema. The commercial version of CRM continues to follow the [versioning doctrine](../../doctrine/versionamento.md); does not replace these contracts.

Declared ranges are intent; a test matrix records proven combinations. Install/Update resolves the full set of dependencies before changing the installation, writes exact versions and digests, and rejects cycles, incompatible requirements, and unknown required permissions. No silently updating shared dependencies to satisfy the latest package.

The simplest start is one active version of each package per installation, with separate activation, settings, and permissions per organization. Concurrent versions per organization multiply data and worker compatibility; They should only enter with their own need and proof.

Communication occurs via public capabilities, with identifiers under the publisher's namespace; not by internal imports, DOM, tables from another module or installation order. Additive fields cannot reinterpret old values. Removing capacity requires depreciation, migration path, and published support term — duration depends on actual, as-yet unmeasured, maintainability capacity.

## Data and rollback: real conflict with current model

**CONFIRMED:** [CLAUDE.md](../../../CLAUDE.md) requires migration, idempotent appendix in the baseline and MANIFEST together. [agent.sh](../../../hostgator-setup-kit/agent.sh) restores previous app/worker/scheduler images when available; does not restore the bank. Disabling an extension does not make its records disposable.

There are two distinct options. Maintaining official schema in the baseline preserves the current installer, but all banks receive these structures and their evolution continues to be linked to the CRM. Installing specific schema with the package alone requires your own runner, inventory, recovery and backup, in addition to explicit review of current doctrine. **There is no automatic dismissal because we call the change a “plugin”.**

**PROPOSED:** first packages reuse already contracted capabilities and storage, without arbitrary SQL. New official module scheme follows the three current artifacts. A generic store also needs a central schema and DIRC; Free JSON does not solve modeling. If pilots require a truly independent scheme, design the doctrinal and operational change before opening this surface to third parties.

Update prepares package, checks preconditions, applies compatible migration, validates and only then activates. Migrations must allow temporary coexistence between previous and new code when there is code rollback. Irreversible transformation requires breakthrough recovery or coordinated restoration; backup without testing is not a guarantee. Workers in progress and dependencies enter the plan. Revert code never automatically repeats payment, message or other action whose execution was uncertain.

## Distribution, authenticity and operation without catalog

**PROPOSED:** separate catalog/reputation API from artifact storage. Publishing produces immutable packages in CI, with source, license, dependencies and component inventory. The client fixes version and digest; Downloads go through size limits and secure extraction before activation.

**CONFIRMED:** an OCI digest identifies bytes and allows detection of changes when received via a reliable channel. Alone, it does not prove who published it. OCI indices describe architecture variants; the existence of one image does not prove support for all. [OCI: descriptors](https://github.com/opencontainers/image-spec/blob/main/descriptor.md), [index](https://github.com/opencontainers/image-spec/blob/main/image-index.md).

There are three different statements: “these bytes correspond to the hash”, “this publisher signed them” and “this catalog authorizes them now”. A signed catalog that links identifier, version and digest already authenticates the artifact in relation to the catalog. The package's own signature adds transportable origin between catalogues; is not automatically required to duplicate the same trust.

**PROPOSED:** evaluate TUF for authorization and updating of the catalog; Sigstore/Cosign for the origin of packages. TUF 1.0.36, 8/5/2026, specifies separate roles, expiration, versions, and chained root rotation to address replay and metadata freezing. Cosign verifies identity/issuer or key and offers local/bundle checks. None attest to the absence of bugs. Prefer maintained implementation to recreating cryptography or an informal subset of TUF. [TUF](https://theupdateframework.github.io/specification/v1.0.36/), [Cosign](https://docs.sigstore.dev/cosign/verifying/verify/).

Maintain trusted roots, rotation history, digests, and previous package locally. Metadata expiration prevents new installation decisions when trust cannot be renewed; does not disconnect an already approved extension. Unavailability, incorrect clock, invalid signature and incompatibility require separate messages. Without a network, it is not possible to discover new revocations; the interface should show the last scan date, without claiming updated protection.

Local restart needs to use present artifacts, no pull required. The [packaging doctrine](../../doctrine/packaging.md) already states that `pull_policy: always` can prevent uploading even with an image on the disk. Private catalogs/installation by file must preserve verification and origin; not be a silent way to ignore the contract.

## VPS cost and cost of maintaining the community

**CONFIRMED:** [docker-compose.prod.yml](../../../docker-compose.prod.yml) fixes memory limits on current services; [.github/workflows/publish-image.yml](../../../.github/workflows/publish-image.yml) publishes `linux/amd64`. These limits and commented peaks are existing context, not measured budget for extensions. Docker does not automatically limit CPU consumption per container. [Docker: resources](https://docs.docker.com/engine/containers/resource_constraints/).

**PROPOSED:** measure CPU, resident/peak memory, disk, connections and latency on the supported host, with concurrent CRM load and caused failures. Include download, decompression, migration, WASM compilation, execution and update; Reserved virtual memory does not equate to resident RAM. Do not promise number of extensions or RAM requirements before this test.

Load functions on demand, limit pools, and shut down idle executors when applicable. Persistent apps declare a need and have quotas. Fifty installed extensions should not produce fifty empty servers. Reserve space for update and recovery; cleanup does not remove the only recoverable version. ARM requires its own publishing and testing, including the WASM runtime and native dependencies.

The public service will incur costs for transfer, storage, CI, backups, abuse, and moderation. Scale by measured packets and traffic; Don’t choose hosting based on “free forever”. Open VSX proves that open registry can be independent of clients, with private instances; It also spells out publishers' responsibility and handling of abuse. This is an operation reference, not an indication to reuse your entire backend. [Open VSX Project](https://projects.eclipse.org/projects/ecd.openvsx), [FAQ, updated 5/8/2024](https://www.eclipse.org/legal/open-vsx-registry-faq/).

## Stars and metrics without inventing a known population

**PROPOSED:** assessments authenticate a central community identity, independent of the local administrator. An editable assessment per account/extension, accompanied by quantity, version and date; complaint, moderation decision and response close the cycle. Self-declaration “I installed” does not equate to a verified purchase: whoever controls the VPS can modify the code and simulate receipts. Multiple accounts remain possible.

Downloads include updates, caching, reinstallations, and automation. Installation reports include only those who participated. Periodic sign indicates recent report, not actual use. Absence of signal may mean failure, telemetry shutdown or lack of network; should not automatically be counted as abandonment.

**CONFIRMED:** [Vivo System manual, chapter 7](../../doctrine/sistema-vivo/07-o-projeto-como-sistema.md) requires consent, declared fields, shutdown and public aggregate, in addition to prohibiting identifiers that reconstruct identity. Your “telemetry does not exist” table is outdated compared to [README](../../../README.md): there is an opt-in for Sentry errors. This consent does not cover adoption metrics.

**PROPOSED:** start with downloads and evaluations; Adoption metrics require independent consent and specific design. Persistent identifier, even random or hashed, can allow correlation; Don't call him anonymous. IPs in infrastructure logs and rare combinations also count. The distinction between anonymization and pseudonymization is in the [ANPD glossary](https://www.gov.br/anpd/pt-br/documentos-e-publicacoes/glossario-anpd); consent does not eliminate this distinction.

Prefer local aggregation and reports without longitudinal linkage for the first trial, recognizing that exact deduplication and retention are unavailable. Publish fields, retention, limitations and aggregates; do not collect individual customer events. A design with a stable ID would require reviewing the tension with doctrine and obtaining a new product decision. Community account and reviews have their own privacy surface; they do not need to link to the VPS identity.

## Loopbacks and missing proofs

**PROPOSED:** Installation failure keeps the previous version and provides a visible fix. Repeated execution failure pauses that capacity, preserves demand and delivers context to someone responsible. Resumption requires correcting the cause or recognizing the condition; don't just clear the alert. Use the [Notice Center in the reference of this research](https://github.com/melgarafael/DeskcommCRM/blob/25edc35b05c8d522e2bfe313863e6003f47b8f56/docs/architecture/central-avisos.architecture.json), existing audit and timeline as destinations to be integrated, with entry through the navigation log. These are proposed integrations, not yet implemented.

Before opening external publication, these proofs are needed:

1. On-screen journey: search, understand permissions, install new package without CRM rebuild, configure, use, update, deactivate and recover history.
2. Two organizations: different combinations, access revocation, no leakage and concurrent execution.
3. Interruption: network outage, disk full, lack of RAM, restart during migration, incompatible dependency and external effect with uncertain result.
4. Confidence: changed package, old/expired metadata, rotation after long offline period and local restore with unavailable catalog.
5. Visual operation: messages in Portuguese, own brand, focus, responsiveness, empty states and responsible person capable of resolving the failure without a terminal.
6. Representative pilot of isolated function and persistent app, with measurements and explicit attempt to exceed permissions and limits.

Automatic tests support this evidence and prevent regressions; They do not replace going through the real experience. None of them were carried out by this report.

**Genuine decisions by the owner:** commitment to maintaining the catalogue/curation; future policy of removing malicious versions already installed, preserving sovereignty and explaining risks; possible longitudinal collection that changes the doctrine. Selecting library, defining namespaces and choosing internal format are technical work. MIT and free are already product direction; making license exceptions would require decision-making, never guesswork.
