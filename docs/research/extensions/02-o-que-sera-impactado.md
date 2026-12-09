# Extensions — investigation 2: what will be impacted

Data: 2026-09-14. Base investigated: `25edc35b05c8d522e2bfe313863e6003f47b8f56`.

**Synthesis:** the biggest impact is not adding screens. It's about ensuring that installing, updating, or shutting down an extension doesn't abandon a demand, silently change an agent's authority, or leave personal data out of existing routines. The architecture needs to maintain identity, permissions, context, next steps and history under the responsibility of the host system. A transversal specialization, such as finance, may remain optional; Serving many niches is not enough to make it a core.

**Status of this investigation:** reading code and doctrine; no production environment, credentials, real data or external services were used. `CONFIRMADO` means demonstrated by the cited implementation; `INFERIDO` describes architectural consequence; `PROPOSTA` still needs to become a contract and implementation. The final matrix is a screen acceptance plan, **not a test run**. No behavior has changed.

## 1. What already exists and should not be recreated

**CONFIRMED — there is a local Skills catalogue.** The page consults `skill_pointers` of the organization and platform (`app/app/ai/skills/page.tsx:24`). Imports ZIP with `SKILL.md`, references and files allowed; validates paths, size and content (`lib/ai/skills/package.ts:97`). Installation copies a platform version to the organization, preserving origin (`lib/ai/skills/install.ts:74`). The pointer only changes after uploads (`:60`); removing the pointer preserves historical versions (`app/api/v1/ai/skills/[name]/route.ts:48`). This provides experience and reusable mechanisms, but not external distribution of executable modules, dependencies between extensions, or global evaluations.

**CONFIRMED — “installed” does not represent all effective availability.** `loadSkills` always reads platform **and** organization, giving preference to the local name (`lib/agent-engine/agent/skills.ts:177`). The turn uses this result (`lib/agent-engine/agent/inbound-turn.ts:1909`). Therefore, removing a local copy that has a global equivalent reveals the global version again. The screen announces “uninstalled” (`app/app/ai/skills/_client.tsx:68`). This is a verifiable divergence through the code chain, with no visual reproduction in this investigation. Migrating only local pointers would lose the inventory of what effectively served each organization.

**CONFIRMED — there are local Skill metrics.** The shift records `skill_activations`, distinguishing mail usage and the signal of possible lost mail (`lib/agent-engine/agent/inbound-turn.ts:2327`). They are not global installations or stars. The README promises community telemetry of **errors**, with choice in the installer (`README.md:489`); this authorization does not amount to consent to measure adoption. The manual requires declared content, shutdown and aggregate returned to the public (`docs/doctrine/living-system/07-o-projeto-como-sistema.md:47`).

## 2. Journeys, navigation, brand and language

**CONFIRMED — there is a single destinations declaration.** Sidebar, hubs and search are derived from `NAV_CATALOG` (`lib/navigation/catalogo.ts:4`, `lib/navigation/registry.ts:94`). The bond interface chooses destinations and preserves essential ports; your own contract says that presentation is not authorization (`lib/navigation/interface.ts:1`).

**PROPOSAL — connection `contribuiçõesDeInterface`.** Design authorized extension destinations on the same catalog and its consumers. Availability of the extension, role of the person and visual preference make up the projection. The route and operation check authorization independently. An eventual use screen enters the relevant hub; installing ten extensions does not create ten required items on the side. Extension management needs to be a retrievable port even when the simplified interface hides the rest.

The flow to preserve is **discover → understand → install → configure → activate → use → resolve failure**. The form must explain the benefit, who can use it, necessary resources, dependencies and additional permissions. “Installed, needs to be configured” cannot appear to be “working”. Pending configuration points to the missing field; failure points to a person responsible and a possible action. Saved links and historical notices should open a readable explanation when the extension is disabled.

**CONFIRMED — brand and language are shared infrastructure.** Brand comes from installation and organization; external outputs use `marcaDaSaida`, and the PDF of LGPD identifies controller/DPO (`CLAUDE.md:125`). The language is `pt-BR` or `es`, resolved by person preference, organization and pattern (`lib/i18n/idiomas.ts:42`). `IdiomaProvider` reconciles the local choice with the server (`lib/i18n/IdiomaProvider.tsx:69`).

**PROPOSAL — `apresentaçãoDaExtensão` connection.** Expose host visual tokens, language, and allowed components. Extension texts have their own identity, readable fallback and translation validation; absence cannot leak a technical key. Theme must declare the area it modifies, with explicit conflict between exclusive replacements. Optional components need to contain the failure itself without destroying the layout, login or the entire page. Validate contrast, density, keyboard, focus, fonts and branding in success and error states; the manifest alone does not prove CSS or code isolation.

## 3. Authority, agents and ongoing operations

**CONFIRMED — capabilities already distinguish human audience and model.** Screen metadata and handlers are separated, with validated join (`lib/mcp/tools/catalogo-servido.ts:42`). Published names are stable contract (`lib/mcp/tools/catalog.ts:17`). Critical capabilities are not automatically enabled per package (`lib/mcp/tools/selecao-por-pacote.ts:74`). MCP checks role and scope (`lib/mcp/server.ts:72`); the AI runtime also enforces its operational scope (`lib/ai/runtime/tools.ts:98`).

**PROPOSAL — connection `capacidadesDisponíveisDaOrganização`.** The same validated source feeds agent configuration, exposure MCP and execution. Installation offers a capability; agent selection/publication grants use within existing authority. Extensions do not receive `service_role` nor the unrestricted `admin` of current internal contracts. Names need a namespace, contractual version and risk classification. Updating does not silently add permissions or change the meaning of the tool used by published agents.

There is strong precedent to prevent old actions: `AgentOperationContext` fixes agent, version and revision; your guard rereads the publication and operational status (`lib/ai/agents/operation.ts:4`). `guardServiceEffect` rechecks this authority and the demand boundary before effects (`lib/customer-service/fronteira-server.ts:59`).

**PROPOSAL — connection `autoridadeDaExtensãoNoEfeito`.** Each execution records the exact version/digest of the package, activation revision, organization, actor and demand. The snapshot preserves the interpretation; does not perpetuate revoked permission. Disabling blocks new invocations and invalidates the review. Immediately before mutation or sending, the host rechecks activation, grant, and demand boundary, including in shifts started before the change. For local writing, the review participates in the same transaction that admits the effect: rereading before and writing after still allows racing. Call cancellation in memory does not replace this save.

An external operation already accepted cannot be “undoed” by shutdown. If the response was lost, the status must be “result to be confirmed”, with reconciliation by the operation identifier; Blind retry may duplicate billing or message. The contract for each effect needs to declare idempotence and resolution of that state.

**PROPOSAL — connection `continuidadeDaCapacidadeIndisponível`.** Failure that prevents fulfilling a commitment opens item visible in the Central and preserves responsible/next step in the demand. When requiring human assistance, use the existing handoff: it silences automation, cancels crons and creates a warning with context (`lib/agent-engine/agent/human-handoff.ts:169`); `buildHandoffSummary` adds what is necessary (`:315`). The human response returns structured to the context. Reactivating the extension does not allow the AI to resume the conversation delivered to the human. The explicit precedent is: capacity only changes owner when the new owner exists (`lib/agent-engine/agent/entrega-de-capacidade.ts:18`).

## 4. Events, automations, and shutdown propagation

**CONFIRMED — internal records are entrusted to the product code.** `registerHandler` accepts replacing an already registered key, useful for local reloading (`lib/event-log/dispatcher.ts:62`); consumers execute in sequence (`:88`). The drain selects only types with current handler (`lib/event-log/drain.ts:102`), recovers abandoned processing (`:78`) and keeps receipts at `consumed_by`. Automation actions receive administrative client (`lib/automation/types.ts:12`) and their registration is overwritten by type (`lib/automation/actions/index.ts:5`).

**INFERRED:** Exposing these records directly to third parties allows collisions and expands the scope of failures. Removing the last consumer of a type leaves pending events out of selection. Updating a consumer by keeping key and changing meaning also compromises the interpretation of historical receipts.

**PROPOSAL — connection `entregasDaExtensão`.** The host manages subscriptions by organization, stable identities, payload version, receipt by recipient, and execution limit. External consumer receives only authorized data. New work is not born for inactive extension; Already accepted work ends under the fixed version when permitted, or is canceled/transferred with reason and next step. Withdrawal does not delete receipts or leave events unaddressed. New extensions do not automatically receive all of the past. Automation actions and their forms need to preserve historical reading when the executor exits.

**CONFIRMED — cache and realtime have usable mechanisms, not an extension protocol.** `AuthProvider` reassembles providers when changing person/organization (`hooks/auth/AuthProvider.tsx:89`). Skills only invalidate local queries after mutations (`hooks/ai/useSkills.ts:23`). The realtime hook uses canonical authentication (`hooks/realtime/useRealtimeChannel.ts:47`), and `useRefetchDeSeguranca` relays, detects divergence and recovers when returning to the tab (`hooks/realtime/useRefetchDeSeguranca.ts:93`).

**PROPOSAL — connection `revisãoDeDisponibilidade`.** A persisted revision governs local catalog, menus, tools, and event subscription. Realtime communicates changes; rereading in focus and reconnection recovers loss. Caches are separated by organization and revision, including workers and open tabs. No cache authorizes effect. The screen reports loss of update; the server bars the revoked action even before the interface receives the warning. Support mode must continue to respect restricted reading and writing.

## 5. Data, privacy and maintenance on VPS

**CONFIRMED — LGPD contains explicit enumerations.** The exporter collects contacts, orders, activities, calendar, tasks, and other sources individually (`lib/lgpd/export-collector.ts:316`, `:556`). Anonymization combines RPC and complementary routines (`lib/lgpd/redact-cascade.ts:106`, `lib/lgpd/cascata.ts:121`). Coverage test discovers tables in `public` with FK for contact and certain column names (`tests/invariants/lgpd-cascata-alcanca-quem-guarda-pessoa.test.ts:78`); does not prove every possible structure of a plugin. Retention has different policies for evidence and reconstructable data (`lib/retention/politica.ts:34`).

**PROPOSAL — connection `obrigaçõesDosDadosDaExtensão`.** Declare personal data, link with organization/contact/demand, export, anonymization, archives and retention. Export and compose should reach inactive extensions. Partial result remains pending and visible; does not mark complete compliance. Cleanup cannot depend on reactivating unavailable or insecure code. This requires maintaining a reliable data adapter or core-managed declarative operations, including after packet removal. Without such guarantee, extension with personal data is not ready for publication.

Reuse existing contacts and links by applying DIRC before creating fields. Niche data does not justify duplicating identity or weakening RLS. Global metrics do not receive contacts, organization names, or operational content; Community identity for reviews is separate from local login. Downloads, reported installs, and reported usage are different indicators. Also measure failures, withdrawals after errors and recovery: stars do not replace operational health.

**CONFIRMED — update changes database before images.** The kit reapplies the baseline (`hostgator-setup-kit/update.sh:145`) and fixes images of the app, worker and scheduler (`:230`). The current rollback reaches the three available images (`hostgator-setup-kit/agent.sh:303`); does not revert the schema. Old comments on the brand still describe rollback only for the app, so they should not support the design.

**PROPOSAL — transition preserving those who have already installed:**

1. Inventory effective capabilities, configurations, versions, data and pending work; include global Skills and local customizations.
2. Introduce contracts and adapters with current behavior preserved. Do not remove existing modules as an incidental effect of modularization.
3. Install one optional pilot per organization, with visible dependencies and fixed versions. Prove coexistence before extracting the next module.
4. Validate update and rollback with new database and previous code, compatible app/worker, missing modules and expanded permissions requiring explicit choice.
5. Separate deactivation, executable removal and data disposal. Withdrawal plan shows demands, automations, agents and dependents reached before the action.

Build and publish remain on the CI, with no compilation required on the VPS (`docs/doctrine/packaging.md:63`). Backup/restore needs to include packages/versioning, data, files, and activation revisions; Restoring just the database does not reconstitute a modular installation.

## 6. PRs and live map

**PROPOSAL:** classify contribution as core, extension, configuration or combined change. Each contribution states inputs, outputs, data obligation, authority, dependencies, event consumer, recovery, and human surface. The contractual matrix must check supported versions, two relevant organizations and combinations; the comparison does not need to enumerate all possible marketplace combinations.

External contributions continue to be welcomed: the on-screen test that requires a complete environment is the responsibility of the maintainer (`.github/PULL_REQUEST_TEMPLATE.md:29`). SDK and reproducible environment reduce this cost. Adding criteria without tools transfers fragility to the creators. Update `CLAUDE.md`, public contract, template, contribution material and maps in the same milestone; maps distinguish existing and proposed (`docs/architecture/README.md:59`).

The loop becomes concrete: authorized event → execution → activity at `LeadTimeline` (`components/kanban/LeadTimeline.tsx:96`) and/or warning at `AgentInboxList` (`app/app/ai/inbox/_components/AgentInboxList.tsx:143`) → person corrects configuration or decides → new effective review. `event_log` serves effects; audit serves screening. Do not issue a decorative event without a consumer.

## 7. Acceptance matrix required by the screen

Environment: fresh installation from the baseline, real test account, two A/B organizations, users with different roles, two browsers and real local dependencies. External effects use a real receiver. Screenshot/trace and layout measurements complement observation; database queries confirm effects, without replacing user clicks. **All scenarios below are pending implementation and execution.**

| Journey through the screen | Adverse path and result to watch | Backend Conference |
|---|---|---|
| Discover and install in A | Unavailable catalog, invalid package, incompatible dependency; understandable explanation and recovery | No partial activation; previous version intact |
| Configure and activate | Missing credential or insufficient permission; nothing appears successful | Distinct configuration activation; B remains the same |
| Migrate and deactivate existing Skill | Global skill, local copy and customization with the same name | Previous behavior preserved in migration; effective deactivation without silent global return |
| Find resource in menus, hub and search | Simplified interface, keyboard, small screen; no hidden buttons | Direct URL respects authorization and activation |
| Install theme and functional module together | Conflict, bad logo, light/dark theme, Spanish and long text | Isolated preferences; visual failure contains its reach |
| Agent use authorized capacity | Capacity installed but not granted; request out of scope | Instructive refusal, audit and lack of effect |
| Shutdown during shift/follow-up | Second delayed tab tries to act; receiver takes time to respond | Review invalidates effect; no duplication; next step preserved |
| Update with pending task/event | Worker restarts; new package breaks; ambiguous external result | Pinned version, receipt, recovery and readable history |
| Resolve Central failure | Human assumes, decides and returns context; queue with no person available | No undue automatic resumption; explicit responsibility |
| Switch A/B and reconnect | Realtime interrupted, tab in background, support session | Unmixed cache; rereading corrects and reports loss |
| Export/anonymize contact with inactive extension | Storage unavailable and resumed later | All sources reached; visible partial failure; B intact |
| Update old installation and restore backup | Updated stock image rollback | Data, customizations, permissions and next steps preserved |
| Evaluate extension and choose metrics | No community account, repeated vote, shipping disabled | CRM works independently; agreed and distinguishable metrics |

These scenarios leverage existing capabilities, orgs/cache, follow-up, branding and update journeys at `tests/e2e/`. Each new spec must enter the CI's actually executed selection or declare the exception; reference: `.github/workflows/e2e.yml:106`. Proof of architecture is ending these journeys without surprise for those who use it, with the same obligation maintained when a part fails or ceases to exist.
