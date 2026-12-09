# Milestone 2 — real bases for declarative installation

**Reference:** `b3a056b85`, in the PR branch #1016, already integrated with `origin/main` @ `60079eb5`. Investigation of 14/Sep/2026, code reading only; no services started, tests/migrations run, or credentials accessed. **CONFIRMED** indicates read code; **INFERRED** indicates consequence without testing; **REQUIRED** translates the approved acceptance into work not yet implemented.

**Conclusion:** we can reuse content staging, immutable versions, pointer publishing, private storage, canonical authorization, and durable request to host. There is neither a separate extension catalog nor a complete installer with source trust in these databases. Activating an already compiled implementation does not demonstrate downloading and installing a new package without rebuilding.

## Approved contracts that limit reuse

PROG-017 *(internal decision document)*, §§4–6 and 12, separates central catalog, admitted local artifact, organization activation/configuration, and authorized actor action. Catalog has its own application/bank; does not receive contacts/conversations or execute on the VPS. Package has identity including source/publisher, exact version/digest, and host agreement. Unknown mandatory metadata prevents activation.

PROG-018 *(internal decision document)*, milestone 2, requires separate service, package actually downloaded, screen installation/configuration, use in A without effect in B and deactivation/recovery. The first host may require a release to introduce these contracts; the proof package must be published after this image and installed without recompiling it.

## Reuse map

| Base CONFIRMED | Archives and actual contract | Consequence for milestone 2 |
|---|---|---|
| Skill ZIP | [package.ts](../../../lib/ai/skills/package.ts:97): SKILL.md, references/, assets/ admitted; relative paths; quantity/size limits; validated matcher; SHA256 calculated per file. | Reuse parser disciplines and instructional errors. Do not reuse the format as if it already declared publisher, compatibility, dependencies, visual contributions or concessions. |
| Prepare and publish | [install.ts](../../../lib/ai/skills/install.ts:27): creates version, uploads files to `{org}/{name}/{versionId}/{path}`, moves pointer after uploads; Upload failure attempts cleanup and preserves orphaned version. | Good precedent for only exposing complete content. Lack of recoverable installation book, coordination between clicks/tabs and reconciliation after fall; sequence of awaits is not a DB+Storage transaction. |
| Immutable local version | [skills.ts](../../../lib/agent-engine/agent/skills.ts:147): `setSkillPointer` derives scope/version name in SQL; [baseline](../../../supabase/baseline.sql:6868) creates anti-UPDATE trigger and pointer indices. | Reuse preparation + exchange of references and history. For extensions, record package identity/digest and activation review separately from skill versions. |
| Existing catalog | [GET skills](../../../app/api/v1/ai/skills/route.ts): catalog are pointers with `organization_id=null`, in the same database as the VPS; list excludes names already copied to the org. | May inspire presentation, does not support shared catalog across installations, revised publication, version withdrawal, or publisher trust. |
| Tenant ticket | [import](../../../app/api/v1/ai/skills/import/route.ts:33), [install](../../../app/api/v1/ai/skills/[name]/install/route.ts), [delete](../../../app/api/v1/ai/skills/[name]/route.ts): manager+, `requireSupportWrite`, guard org, audit. | Reuse wrappers/guard/audit and trusted origin from org. The skills manager role does not replace approved admin authority to configure extensions. |
| Private assets | [baseline](../../../supabase/baseline.sql:4982): private skill-assets bucket; reading the prefix of the org or platform itself; written via service role. | Reusable local storage standard. An artifact shared per instance needs its own policy, without granting access to org configurations/secrets. |
| Consumer at the agent | [loadSkills](../../../lib/agent-engine/agent/skills.ts:177) reads every run; [inbound-turn](../../../lib/agent-engine/agent/inbound-turn.ts:1936) resolves and matches content by signal; references only for matched skills. | New content can now change a shift without restarting. This proves a content class, not generic UI nor new tools/code. |
| Request to host | [system/update](../../../app/api/v1/system/update/route.ts), [system/agent](../../../app/api/v1/system/agent/route.ts), [agent.sh](../../../hostgator-setup-kit/agent.sh): persisted run, heartbeat, progress/end, host pull request and execute update.sh known. | Reuse the order/execution separation and correlation per run. The current contract only includes core updates; it does not accept package operations nor should it receive arbitrary shell, URL or compose. |

## Differences that prevent literal reuse

**CONFIRMED — skill catalog is not opt-in.** `loadSkills` includes global platform before installation and allows override by name. DELETE only removes the org pointer; the global may reappear. **INFERRED:** Using this mechanism alone would cause “disable extension” to re-enable default behavior. New contributions need to resolve explicit availability/activation, preserving the skills' legacy behavior.

**CONFIRMED — copying skill does not copy its package.** `installPlatformSkill` copies body/matcher/manifest and registers `forked_from_version_id`, but does not copy files. [readSkillReference](../../../lib/agent-engine/agent/skill-references.ts:47) searches the org prefix and the new versionId. **INFERRED:** a platform item with references will not have its files in that destination just by installing; body-only seeds do not demonstrate this path. It is necessary to copy bytes or resolve to an immutable source admitted with appropriate authorization.

**CONFIRMED — registered digest is not verified download.** The parser calculates hashes on the received upload; does not compare package with external reliable digest. `readSkillReference` checks path/kind in the manifest and then returns `data.text()`; does not reconfer size/SHA256. There is also no root of trust, catalog signing, expiration, key rotation, or stale catalog protection in these modules.

**CONFIRMED — there is a bounded experimental precedent.** [verify-image.mjs](../../../experiments/extensions/runtime/container/verify-image.mjs) downloads bytes from an OCI index, compares SHA256 with already known pin in profile.mjs, and checks digests by architecture. Does not download layers or install extensions. Reusable: check bytes against accepted references, before interpreting/publishing. It is not a catalog trust protocol; Do not copy your image pins to a package deal.

**CONFIRMED — hostile input still requires its own limits.** ZIP uses `unzipSync`; The comment itself records that the declared false size is only detected after decompression. The route materializes multipart and the file buffer; Content-Length is just early rejection. **REQUIRED:** download/parser of the new format with effective byte limits and work, without evaluating JS, SQL, shell or free HTML; do not convert skill numbers into product budget without deciding the pilot format.

## Download, trust and operate locally

**CONFIRMED:** [outbound-url.ts](../../../lib/automation/outbound-url.ts) and [outbound-ip.ts](../../../lib/automation/outbound-ip.ts) offer scheme/destination guards and DNS resolution; [call-webhook.ts](../../../lib/automation/actions/call-webhook.ts:112) does not follow redirects and imposes timeout. The DNS guard declares a rebinding window between checking and connecting. These are reusable parts, not a ready-made downloader.

**REQUIRED:** catalog origin supported by installation, exact package reference, validation of trust metadata and digest/byte size, compatibility before activation and local persistence of the supported artifact/decision. Failure/outage cannot replace active version. URLs and packet redirects cannot turn a tenant click into internal network access. The proof loopback source must be explicit configuration of the isolated environment, without loosening the guard of tenant destinations.

PROG-017 §12 already determines a library/protocol established for trust, without its own encryption; the concrete choice remains open. Hash delivered to the file by the same origin does not prove publisher. Without a catalogue, content already supported remains available after restart; expiration limits new admissions, does not turn off local execution. The A/A/A decisions of DEC-004, reproduced in PROG-017, already establish prior review, local decision on installed version and downloads/evaluations without persistent adoption identifier: these are not questions to be reopened.

## Instance, organization and actor

**CONFIRMED:** updating core requires `is_platform_admin`; the host authenticates via internal bearer and receives `{update_requested, run_id}`. [update-run.ts](../../../lib/system/update-run.ts) distinguishes dispatched request from result, but expired run does not prove dead process. `.update.lock` only coordinates the current updater. **REQUIRED:** a new shared operation cannot declare delete with core update just by creating another independent lock.

**APPROVED:** shared binaries/schema are platform authority; organization admin activates/configures what the installation made available. Concessions restrict the actor's authority; Installation does not grant shipping, cash or database permission. One code version per instance is not the same rule as customizable skill forks.

**CONFIRMED:** [McpContext](../../../lib/mcp/types.ts) contains administrative client Supabase; cannot be delivered to the package. [tools.ts](../../../lib/ai/runtime/tools.ts) already selects/guards core tools. **REQUIRED:** declared actions reference supported host operations, with validated payload and org/actor resolved in the backend; package configuration does not invent handlers, SQL, tokens, or AI authority. Deactivation must be reevaluated in effect, not just when setting up the screen or starting the turn.

## Minimum of the real journey and choices still open

**REQUIRED for milestone 2:** versioned declarative contribution contract; catalog with own database/artifacts and publication of the package after build; local checker; distinct artifact/installation/activation/configuration and operation records; real CRM renderer/consumer; screen with progress, reason for refusal and recovery; RLS/grants for direct access; audit; A/B usage and deactivation proven by the interface. New host tables follow migration + baseline + MANIFEST. This can start without external executor or package SQL.

| Issue not yet specified in the approved section | Alternatives and consequences, without implicit decision |
|---|---|
| Which contribution is the first package? | Appearance theme/widget is a candidate in PROG-018; skill is a precedent for content already consumed. Choosing skill alone does not prove the proposed visual composition; choosing widget with action requires corresponding domain agreement. |
| Who supports a purely declarative shared package, without binary/schema? | Platform admits and admin of the active org: makes the shared border clear, requires passage through the operator. Delegation by local policy can reduce steps, but needs to explain permitted origins/profiles; manager+ of skills does not automatically grant this. |
| Where are the pilot's admitted bytes? | Local storage/DB allows consumption by the existing app without access to the host; Host-managed directory preserves infrastructure separation but requires delivery/volume and operational coordination. Both need to survive without a catalog and preserve digest/version. |
| What is the minimum package format? | Strict JSON with known contributions reduces parsing surface; ZIP with manifest+assets reuses content organization, but adds extraction, limits and integrity of multiple files. Do not include a “for later” code/SQL property. |
| How does the configuration evolve when the version changes? | Maintaining version-validated configuration or strict declarative transformation have different impacts on recovery. Do not choose destructive migration, silent overwrite or reset as an unwritten rule. |
| How does the operator introduce another source of trust? | The protocol supports alternative origin, but bootstrap/rotation/revocation and admin UX still need concrete contract. Private files undergo the same local validation, without inheriting official reputation. |

**Limit of this investigation:** reading findings and architectural impacts; no claims of journey, isolation, installed download or green test. The research paths were skills/import, Storage, AI consumer, updater, network guards and the experimental byte checker. The isolated runtime investigation was not repeated.
