# Native distribution AMD64 + ARM64 for self-host on Oracle

Data: 2026-09-29
Estado: approved by owner on 2026-09-30; pending implementation

## Objective and limits

Allow a fresh clone to install and update the product on Ubuntu `linux/arm64` (Ampere/Oracle) with the same version and same capabilities offered on `linux/amd64`: app, worker, scheduler, IA, WhatsApp NOWEB, media, Supabase external or single-server, and the optional WhatsApp calling and SIP telephony profiles. The normal path uses published images; does not compile the CRM on the user's VPS. Support for AMD64 remains. An optional capability being available does not automatically turn it on or dispense with credentials, numbers, SIP trunk, and network configuration.

This change does not include: migrating data from another VPS, obtaining third-party credentials/accounts, contracting SIP, activating WAHA Plus, guaranteeing throughput on an unmetered CPU configuration or changing the user's AI provider. Oracle is the first test target; distribution should be by architecture, not by cloud provider.

## Measured status on 2026-09-29 and gaps

- The four own images (`deskcommcrm`, `deskcomm-worker`, `deskcomm-scheduler`, `deskcomm-voice-agent`) published in `:stable` have only `linux/amd64`. The `.github/workflows/publish-image.yml` workflow compiles for this platform only. `stable`'s job expects the four images, but the kit check checks for the presence of tags, not the platform within the manifest.
- `hostgator-setup-kit/_common.sh` refuses new installation on ARM64. An existing ARM64 installation can enter the recovery path by local build. This protection must be preserved until there is a multi-architecture release and then replaced by checking the *target version*.
- The default WAHA Core `devlikeapro/waha:latest-2026.7.2` is only AMD64; `devlikeapro/waha:noweb-arm-2026.7.2` is ARM64. Compose uses NOWEB. Image WAHA explicitly chosen by the operator cannot be exchanged silently; must be validated or rejected with correction instructions. Sessions and volumes must not be deleted when changing the image.
- The current digests of WaCalls and Asterisk, in addition to Redis, SRH and Caddy, already announce ARM64 and AMD64. This proves image availability, not full call or SIP functionality on Oracle. `voice-agent` itself still needs native build and smoke ARM64.
- `install-single-server.sh` prepares and uploads Supabase before calling CRM installation. The 11 official Compose images from ref pinned `self-hosted/v0.8.1` announce ARM64 and AMD64, but lack a gate in the CI and a preflight before creating the network, database and local credentials. A bump from this ref should remake the conference.
- `update.sh` changes checkout and can apply `baseline.sql` before pulling new images. A missing manifesto may therefore be discovered too late. The preflight must precede any change in the database and any service stop.
- The current installer may fall into `stable`, `latest`, or local build when a published assembly is missing. In ARM64 new, this should not convert publishing error into long build, emulation or version mixing.

### Base update on 2026-09-30

Upstream incorporated PR #1938 between the writing and approval of this document. At `main` in `79e0a6b13`, the four images are already built in runners AMD64 and ARM64; the four public `:stable` already advertise on both platforms; the kit accepts `aarch64`/`arm64` and selects WAHA NOWEB ARM. These items are no longer new implementations and become invariants to be preserved. The gaps still open are: checking *the architecture present* in each image of the target version before installing/updating; prevent silent fallback to channel or local build on ARM64; protect single-server and update before effects; probe the `voice-agent` runtime and voice profiles; automate the checking of Supabase pinned images; and document/prove the end-to-end Oracle journey. The plan should work on this `main`, without duplicating the PR #1938.

## Publication design

1. In PR that affects image, build and run native probes on both architectures, using runners AMD64 and ARM64. The gate covers app boot, PDF extraction within the artifact, `event_log` loop in the worker, scheduler crontab and `voice-agent` boot/health route. The voice test that requires external services is in an integration environment, with results explicitly separated from smoke without credentials. Do not treat `docker build --platform=linux/arm64` without running as proof of runtime ARM64.
2. In `main` and in the release tags, build the four images per architecture and publish specific digests; Mount a multi-architecture OCI index per image only after both builds pass. Publish numeric tags based on these indexes, never from an isolated variant. Preserve the `APP_VERSION` the same in both architectures and the identity of the commit.
3. Before promoting `stable`, check by manifest that **each of the four numeric tags** contains `linux/amd64` and `linux/arm64`, and that the smokes from both platforms have passed. Do not promote if any fail or are skipped unduly. `latest`/`main` also cannot point to an incomplete index. Promoting four tags in the registry is not an atomic transaction; the installer should prefer a full version number and fix it to the four references, never rely on four independent readings of `stable` on the go.
4. Preserve generic image model, no built-in client secret, upstream CI publishing, and immutable version tags. The user fork does not automatically replace the official GHCR namespace; Upstream PR and merge are the path to distributed support. Until then, a fork can publish its own artifacts under its own namespace, with the same proofs, but not declare the official registry as fixed.

## Installation, update and recovery

- Normalize host architecture (`x86_64/amd64` and `aarch64/arm64`) in a single helper. Unknown architecture is a clear error. Do not use emulation as a product path.
- Resolve a single target version. Preflight queries the manifests of the four proper images for the effective architecture, validates the configured WAHA variant and the upstream images used by the chosen mode. Differentiate `tag inexistente`, `arquitetura ausente`, `registry inacessível` and `credencial necessária`. Check failure is not assumed success: terminate before changing state, with recoverable next step. For a non-network operator, allow only explicitly requested and verifiable recovery mode, without changing version or database.
- In ARM64 new, default WAHA = official NOWEB ARM variant of pinned version; at AMD64 keep current default. If `WAHA_IMAGE` was defined explicitly, preserve and check. When updating an old ARM64 installation with default AMD64 recorded in `.env`, offering safe and explicit migration to the ARM variant, maintaining volumes/sessions and providing rollback; Do not replace a Plus/Core-licensed image.
- `install.sh` preflights before writing image references, applying schema or uploading containers. `install-single-server.sh` does this **before** downloading/running `setup.sh`, creating network, credentials and database. The single-server preflight follows the pinned ref and checks the effective Compose, including override, so as not to forget new services. If the verification fails, the VPS is untouched.
- `update.sh` preflights target version and architecture before checkout, upgrade-conditional backup, stop, and `baseline.sql`. Then, follow the current order of backup, schema, pull, restart, health and repair. If a subsequent failure occurs, do not sell automatic “bank rollback”: preserve backup, signal partial status and guide recovery with existing commands. The update never silently downgrades or mixes images from different commits. An old copy of `update.sh` does not retroactively gain preflight; The first pass of a legacy installation requires a documented/validated bootstrap that gets the new kit before touching the bench.
- Maintain the recovery path for existing ARM installations that depend on local build; do not remove it when turning. An old non-ARM release remains unavailable for normal ARM installation/rollback. The CLI should explain this before changing the database. AMD64 continues to work with the same defaults.
- Tune messaging, diagnostics, and documentation to recommend Oracle Ampere without promising a fixed amount of RAM or latency. The installation checks memory, CPU, disk and architecture before single-server mode; the operation checklist measures `docker stats`, swap/OOM, space and response times, especially with voice activated.

## Services and proof of operation

| Surface | Accept ARM64 |
|---|---|
| App and AI | Authenticated UI, agent creation/test, call to configured provider, recording `ai_agent_runs` and `llm_calls`; in case of failure, record the cause and do not count the integration as validated. The external credential is required for the actual test. |
| External database | Fresh installation scheme, cross-tenant RLS, authentication, Realtime and Storage. Public URL and secrets only in expected env/headers. |
| Single server | Supabase pinned goes up with healthy Auth, REST, Realtime, Storage and Postgres; idempotent onboarding and re-execution; 11 official images and override rechecked after bump. |
| WhatsApp | WAHA NOWEB ARM pairs, receives/sends messages, restarts without losing session, processes media and webhook with HMAC/idempotence; Real channel test only with authorized number. |
| Workers | `event_log` drained by worker and scheduler fallback; it's not enough `/healthz` green with a broken bow. |
| Voice WhatsApp | WaCalls on profile `voz`, with round-trip calling and media; check UDP 7881, VCN security and Ubuntu firewall, without opening extra ports by default. |
| SIP/telephony | Asterisk and `voice-agent` in profile `telefonia`, SIP/RTP (5060/UDP and range 10000–10200/UDP as per compose), authentication/trunk, handoff and drop handling; multiarch images are not enough as proof. |
| Operation | Fresh installation, update, backup/restore tested, restart/reboot, diagnosis and healthcheck at ARM64 and regression AMD64. |

Voice profiles remain optional and turned off until configured. Acceptance testing distinguishes: (a) offline build/boot of the artifact, (b) local integration with fixtures and clean database, (c) real call with authorized external services, credentials and ports. Do not mark (c) as complete based on (a) or (b). For a 2 OCPU/12 GB Oracle VM, confirm capacity with representative load; Simultaneous Supabase self-hosted, CRM, WAHA and voice may compete for CPU despite available RAM. If the margin is not enough, separate Supabase/voice or increase OCPU without changing the product architecture.

## Testing, documentation and delivery

- Shell tests cover architecture detection, defaults WAHA, custom image, incomplete manifest, registry unavailable, release prior to ARM support, single-server failing before creating state, and update failing before schema. CI exercises the kit on both architectures where there is logic dependent on `uname -m`.
- `test:db` covers schema/RLS if the implementation touches migrations; `test:e2e` and visual proof cover the affected installation/use journey; `test:shell` is required for kit, Compose or Dockerfiles; `gov:verify` and image smokes enter closing. Tests on real ARM/native ARM runner, not just QEMU. Update `docs/doctrine/packaging.md`, deployment/Oracle runbook, compatibility matrix and examples without requiring manual editing of files on the VPS.
- Publishing criteria: A release is only announced as supported after public manifests of four images, all relevant gates green, and a clean ARM64 installation verified to the UI. Actual telephony testing is only announced when performed with appropriate infrastructure; otherwise it remains “pending external validation”, not “working”.

## Proposed implementation sequence

1. Write tests that fail for architecture/preflight and incomplete publishing; update CI matrix with native runners.
2. Produce multiarch indexes for the four images, validate the gate and channel promotion.
3. Make the kit sensitive to the target architecture and version; fix default WAHA and protect single-server/update before mutations.
4. Complete operational documentation and tests AMD64 + ARM64, including optional profiles in an environment that allows real testing.
5. Open PR upstream from the user's own fork, without touching the production installation until the release is validated. When deploying Oracle, configure VCN/firewall, domain, TLS, backups and monitoring; changes to GitHub do not automatically deploy without a deliberate update mechanism.

## Risks and decisions pending proof

- Upstream images were manifest verified on this date. Mobile tags or a new pin require automatic re-verification; manifest does not equate to functional compatibility.
- WAHA Plus ARM depends on private image/license and has not been validated. Preserve explicit configuration and do not declare Plus support without your own proof.
- The registry does not promote four tags in a transactional manner. Effective protection is pin by version and preflight the suite before installation/upgrade.
- Actual voice path depends on account/number, SIP trunk and external network rules. Without these elements, deliver image, boot, and local testing support while keeping end-to-end validation open.
- Detailed CI strategy must maintain existing mandatory checks (`imagens-ok`) and fork PR security rules: unreviewed code does not publish in official GHCR.
