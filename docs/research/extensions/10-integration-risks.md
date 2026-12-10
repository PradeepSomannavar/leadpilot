# Declarative integration — risks and minimum viable

14/Sep/2026 · reading in the PR branch #1016, commit `b3a056b85`.

Escopo: milestone 2; documentary research, without implementation, services, tests or SQL executed.

Autoridade: PROG-017 *(internal decision document)* §§5–6, 9–11 and PROG-018 *(internal decision document)* milestone 2/P0-03, 04, 07, 12, 13/P1-22. AGENTS/CLAUDE read; Previous experimental figures are not proof of this integration.

## What already exists and what its evidence allows us to affirm

**CONFIRMED by reading**, with lines from the review above; no tests were rerun in this research.

| Existing part | Concrete evidence | Consequence for integration |
|---|---|---|
| Skill parser | `lib/ai/skills/package.ts:30,39,97,137,194`: up to 64 files, 1 MiB/file, 5 MiB uncompressed, refuses absolute paths/`..`/backslash, restricted asset types; dedicated frontmatter | Reuse hostile criteria and cases; its format is skill content, not a contribution manifesto. |
| Incomplete limits before allocating | `package.ts:98–102,135`: the code itself declares false ZIP size as residue; counting occurs after synchronous inflation. `app/api/v1/ai/skills/import/route.ts:38–59` uses Content-Length before materializing multipart | Don't call this flow a hard CPU/RAM limit. Missing/false header does not limit the bytes actually received before `formData()`. |
| Identity and skill hash | `package.ts:173,216`; `lib/agent-engine/agent/skills.ts:113`; `lib/ai/skills/install.ts:44`: name just needs to be non-empty, it goes into the Storage key; hash is calculated on received file | Hash records content, does not authenticate origin/publisher. Do not use a free name as a path or confuse local version UUID with public/compatibility version. |
| Local publishing by pointer | `lib/ai/skills/install.ts:20–60`: files before pointer, cleanup attempt on upload failed; orphaned version remains. `lib/agent-engine/agent/skills.ts:147–166`: version/name/org checked in the pointer's SQL | Leverage preparation before activation and explicit scope; Resumable Durable Operation, Deletion/Idempotence, and Reconciled Cleanup are still missing for extension. There is no single Storage+database transaction. |
| Separation between organizations | `app/api/v1/ai/skills/import/route.ts:33,70`: org comes from requireRole; `install.ts:74–105`: skill installation copies to the org | Guard and isolation are useful precedents. Skill manager role does not authorize instance installation: PROG-017 separates platform administration and org activation/configuration. |
| Central navigation | `lib/navigation/catalogo.ts:105`, `registry.ts:94`, `interface.ts:6–17,49–83`: static catalog, host icons, known destinations and filtered preferences | Compose with existing catalogue/projections; today new destiny demands code. Do not create a parallel sidebar or transform preference into authorization. |
| Interface Reconciliation | `hooks/auth/InterfaceRefresh.tsx:23–62,70–95`: generation by user/org, no-store reading, org comparison, Realtime, focus/online and polling | Extend the default for activation/configuration review. Today it observes preferences in user_organizations, not installed extension. |
| Protected network on other streams | `lib/automation/outbound-url.ts:18`; `outbound-ip.ts:95`; `actions/call-webhook.ts:68–75,112–121`: scheme/IP/DNS, manual redirect, timeout | Reuse criteria; `outbound-ip.ts:88–93` admits interval between DNS validation and connection. Do not claim that copying the guards terminates SSRF/rebinding. |
| IA runtime allowlist | `lib/agent-engine/edge/egress.ts:80–110`: config derived host/port, manual redirect | Authority reference outside the payload; It is not package-ready client: it lacks full origin policy, bytes, authenticity and persistence. |
| Deactivation in effect | `experiments/extensions/state/fixture.sql:114–122`, `state/probe.mjs:147–174`: storage with shared lock and loose reading check | Previous experimental evidence; There is no such contract integrated into the product yet. `lib/agent-engine/agent/skills.ts:170–190` recharges skills at the start of the run, without proving revocation during the run. |

## Compatibility that needs to be explicit

**PROPOSED for the pilot:** single versioned declarative format, explicit host contract and immutable package version, separate from the CRM version and configuration/activation revision. If there is your own data, also declare your contract; Visual Pilot does not gain package SQL/migrations.

Compatibility must be a function shared by intake and reading/rendering, including after updating the CRM. Do not use `package.json` as the product version. Refuse unknown principal format, mandatory action, permission, or capacity; only allow optional presentation metadata in a delimited and limited area.

Persist exact identity `(origem, publicador, id)`, version and digest; the same identifier/version with different bytes is conflict. Do not derive identity from translated title. The catalog cannot choose another origin for an already supported identifier.

To reduce the pilot, only admit packages without dependencies and simple contributions that do not compete for exclusive areas. Declare this capacity as absent and refuse manifestos that require it; Don't ignore dependencies silently. Future resolver needs to refuse cycles/conflicts and record exact set without implicit upgrades (PROG-017 §5).

An active version per extension/instance follows the approved contract; activation/configuration is per organization. Updates that affect another org require compatibility of all orgs before changing the pointer. Customizable copying of skills maintains its own semantics.

## Minimum trust for separate catalog and new package without rebuild

**PROPOSED, local pilot with established trust:** catalog in separate process/service, own data and immutable artifacts; CRM only receives public metadata and downloads declarative JSON. The renderer and generic route belong to the CRM image; publishing a new document that uses already implemented capabilities does not require a new image.

The installation administrator provisions, via trusted local channel and outside the catalog response, exact origin and an `(publicador, id, versão, tamanho, SHA-256)` admit list. This list is protected state of the installation, not editable field per tenant or remote document. A new package requires explicit admission to this list, but not rebuild. The separate service serves discovery; cannot expand the entrusted set alone.

**Real anchor:** identity of the operator and the origin from which he obtained/checked the admitted bytes. Copying to the list a digest informed by the same unverified catalog eliminates the independence of this conference. Hash alone detects difference; does not prove authorship, review or harmlessness.

For the local bench, HTTP can be an exception only for previously authorized exact address/port and controlled synthetic service; never a general “allow private network” option sent by the packet. Outside of this workbench, require HTTPS with certificate validation and provisioned origin. TLS authenticates the configured service, not the author of each packet nor a malicious update to that service.

The UI installation request takes identity/version, not free URL, path, SQL or command. The host resolves the target into its local policy, checks limits, admitted digest and manifest; only then does it persist and make the package usable. Partial download, divergent identity and incompatible version leave the previous version intact.

Not TUF or Public Marketplace: Manual trust by artifact does not provide automatic authenticated discovery of future versions, delegated rotation, general frozen catalog detection, or offline updated revocation. This should appear in the pilot report and administrative configuration.

**Alternative A — immutable catalog admitted:** the owner approves its digest and origin outside the catalog; after checking these bytes, the host admits only the packages/versions/digests enumerated in them. New catalog requires new external approval; there is no automatic update or promise of revocation. This replaces the manual per-artifact list described above, without extending the authority of the remote service.

**Alternative B — existing TUF client:** there is no direct TUF dependency on the inspected `package.json`; A library with persistence in DB was not verified in this reading. Its adoption is conditioned on a public storage/caching API that preserves trusted root, versions and consistent updating in the database, including under concurrency, without requiring Next's persistent filesystem or reimplementing cryptographic checks.

**Proposed replaceable contract:** admission of trust returns identity, version, size/digest and evidence of decision; Limited download, compatibility and activation remain separate agreements. Persist the DB declarative artifact, trusted state and operation/revisions. A and B must deliver this same result; Changing the verifier does not allow silently revalidating packages using a weaker policy. No alternative supports external JS/SQL at milestone 2.

For public distribution, evaluate maintained TUF implementation: trusted root outside of initial download, roles/signatures, versions/expiration, consistent snapshot, key update, and rollback/freeze/mix-and-match defense; These guarantees have their own operation. Do not create homemade cryptographic protocol. TUF checks distribution; it does not define the format of the extension nor attest to the security of its behavior. [TUF Specification, §§1–2 and 5](https://theupdateframework.github.io/specification/latest/).

## Parser, targets and assets

**PROPOSED:** JSON UTF-8 without ZIP in the first profile reduces extraction and decompression. Limit bytes actually read before JSON.parse, with full deadline and body cancellation; Content-Length only serves as an early opt-out. If there is transport compression, the ceiling needs to reach the decoded bytes. Do not accept declared size as proof.

Fix and publish, before implementation/testing, depth ceilings, nodes/components, fields/keys, arrays, texts, configurations, contributions per package and total assets per org. These are technical parameters to measure, not SLA. Small JSON still requires rendering budget; Recursive validation without limited depth may fail before returning an error.

Discriminated/strict scheme in authority parts; reject duplicate/ambiguous keys and dangerous names for object composition. Never merge unrestricted manifest into host config. Text remains text: no HTML, JavaScript, executable expressions, global CSS, imports, remote sources, or SQL. Themes only use tokens and host-validated/enumerated values.

In pilot, prefer host icons and no external URL/assets. If assets enter later, references by verified local identity, supported MIME/type/size and safe response; reject active SVG/HTML in this profile. New origin requires operator admission, not legacy catalog permission.

Action/link routes are host-resolved IDs knowns, with no `javascript:`, URLs network relative (`//`), arbitrary destinations, or privileged actions chosen by the packet. Even a link opened only in the browser can leak context and contradict the promise of no external network.

If in the future there is a download via an external hostname, evaluate the real connection: DNS/IP allowed linked to the socket preserving TLS/Host, or equivalent egress restriction; block redirects or validate each hop. A DNS check followed by an independent fetch stops running. Destination allowlist and network layer defense are complementary. [OWASP SSRF Prevention](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).

Do not use IDs/titles as physical paths. Store by host-generated opaque key; if there is filesystem, validate root/ownership/containment and links, write unique temp and promote atomically. Avoiding compressed files in the pilot avoids introducing extraction, but does not authorize relative path received from third parties.

## Deactivation, resumption and unavailability

**PROPOSED:** identity/version persisted and idempotent installation operation, prepared before atomic pointer swap, with failure/step/next step. Restart checks postconditions and resumes or terminates; it does not download again because it assumes that a timeout means “it did not happen”. Only clean proven artifacts without references.

Locally persist validated artifact, trust admission, contract, configuration, and revisions. Catalog disconnected prevents new discovery, does not open already supported extension or restarts the CRM. Display last appointment and unavailability; catalog cache does not become authority to install unsupported package.

Deactivation changes state/revision in the org and preserves configuration/history. Generic page, endpoints and any effect consult the current state; hiding menu is not enough. For local writing, validation and effect share transaction/guard; for external effect sent, record uncertainty and reconcile, without announcing retroactive undoing.

Compose the extension review with the existing reconciliation: invalidate data by org and review the focus/reconnection; old answer from A doesn't go into B. The backend remains authoritative if Realtime goes down. Simplified navigation, language and branding cannot disappear upon activation.

When reconnecting, reconciling catalog/admissions and presenting warnings. DEC-004/PROG-017 §11 already determine: removal prevents new official installation; Supported local version has explicit local decision, without hidden remote shutdown. Offline knows no recent revocations; metadata expiration restricts new decisions, does not retroactively revoke the admitted execution.

## Cost and evidence still needed

**INFERRED:** the first cost is maintaining the contract, storage and recoverable operation, not hiring an executor. This declarative profile does not require a container per extension; Separate catalog, publishing and availability continue to require responsible, backup, distribution and diagnostics. There is no VPS cost or capacity demonstrated by this reading.

Measure catalog/artifact size and retention, download and parsing time/bytes, cost of rendering maximum set, review queries per user/tab, concurrency and version cleanup. Sharing query/review reduces polling multiplication per widget; Local access should not depend on synchronous consultation of the catalog.

Minimum acceptance still pending: publish package after CRM build and install it from the screen; use A without affecting B; refuse actor without role, incompatible version, tampered digest/origin and excessive payload; repeat click/tab; stop download/activation and restart; disable with old tab; operate installed with catalog disconnected and reconnect. Prove understandable error and backend effect, not just HTTP return.

For public advancement, there is still a lack of authorship/publication review, library and trust operation, key management/recovery, incidents/revocation, compatibility matrix and external creator following documentation. The local pilot does not close these gaps or the executable/data milestone 4.

Reproducible method: `rg --files` to find modules; `rg -n` for contracts/guards/reconciliation; `nl -ba`/`sed -n` in the aforementioned files; `git rev-parse --short HEAD` and `git branch --show-current`. External primary sources consulted on 14/Sep/2026. No secrets, services or databases were accessed.
