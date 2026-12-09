# Investigation 1 — What impacts the extensions platform

**Photograph:** `main` in `25edc35b05c8d522e2bfe313863e6003f47b8f56`, investigated on 09/14/2026. **Scope:** existing bases and contracts on which the proposal depends. Reading code and doctrine; no services, banks or user flows were executed. This document is not evidence of on-screen operation.

**Summary:** there are good points for reuse: capabilities catalog, derived navigation, skill versions with pointers, durable events and screen-driven updating. These mechanisms are built for trusted code published alongside the product. They do not yet offer isolation, granular permissions, standalone installation, or third-party compatibility. The architecture must preserve three distinct levels: package available in the installation, capacity activated in the organization and action authorized by the actor. The bank and pending jobs need to participate in compatibility from the first pilot.

**Caption:** **CONFIRMED** is seen in this photograph; **INFERRED** is a consequence of the observed design, without testing; **PROPOSED** is a recommendation, not yet an approved contract. References `arquivo:linha` identify the evidence. Old state documents declare themselves to be historical photographs (`docs/current-state.md:13`); were not used as evidence of current status. `graphify-out/` does not exist in this worktree: the investigation used searches and direct reading.

## 1. Identity, access and authority are core contracts

**CONFIRMED.** `requireRole()` validates the session, resolves organization by trusted source, queries the effective role in the bank and demands MFA when the session must prove it (`lib/auth/require-role.ts:52`, `:94`, `:115`). SQL helpers also recognize administrative monitoring with delimited access (`supabase/baseline.sql:18410`). Don't just copy the organization identifier from an extension.

There are four human roles; TypeScript adds `ai_operator`, exclusive to AI operation, between attendant and manager. He should not become a team option or be introduced in `user_organizations` (`lib/auth/types.ts:7`, `:23`, `:47`). Authorization to install on the server also differs from administering an organization: the current update requires `is_platform_admin` (`app/api/v1/system/update/route.ts:26`).

**CONFIRMED.** Ticket MCP validates bearer with prefix `dsk_`, hash, expiration and revocation; derives organization and role from the token (`lib/mcp/auth.ts:77`). The tool definition only distinguishes the scopes `mcp:read` and `mcp:write` (`lib/mcp/types.ts:29`). The server hands over an administrative Supabase client to the handlers (`lib/mcp/server.ts:63`); this client ignores RLS (`lib/supabase/admin.ts:2`). `requireRole()` is session entry, while MCP has its own authentication: future integration cannot assume that any HTTP route already accepts any token.

**INFERRED.** Exposing the current `McpContext` directly to third-party code would be equivalent to relying on that code to filter all organizations. RLS would not correct the omission. Generic read/write scopes also do not represent a permission like “query appointments only”.

**PROPOSED.** Keep identity, grant and revoke in core. The extension supports delimited operations, without administrative client, core SQL connection, or host credentials. Each call must cross the current authorization of the organization, actor, extension and resource. The external contract preserves Zod, API formats, auditing, and canonical errors required in `CLAUDE.md:40`–`73`.

## 2. The skills marketplace is a useful precedent, with different semantics

**CONFIRMED.** Migration 0068 added manifest, fork origin and skill activations. The platform catalog consists of lines with `organization_id null`, in the same database as the installation, readable by authenticated users (`supabase/migrations/20260724120000_0068_skills_marketplace.sql:5`, `:40`). Does not represent a shared catalog between VPSs.

The importer accepts ZIP with `SKILL.md`, references and assets allowed; validates paths, boundaries, and file hashes (`lib/ai/skills/package.ts:30`, `:97`, `:194`). Publish creates version; activate moves pointer checking organization and name in SQL itself (`lib/agent-engine/agent/skills.ts:101`, `:147`). The importer only moves this pointer after uploads (`lib/ai/skills/install.ts:20`). They are reusable preparation and activation patterns.

**Decisive limitation:** `loadSkills()` also loads platform skills without explicit installation; the tenant can overwrite them by name (`lib/agent-engine/agent/skills.ts:170`). The API itself explains that a catalog skill works before it is “installed” (`app/api/v1/ai/skills/route.ts:10`). Uninstalling only removes the organization pointer (`app/api/v1/ai/skills/[name]/route.ts:47`), allowing the platform version to prevail again.

**INFERRED.** This semantic would cause serious surprise in optional modules: “uninstall” could reactivate factory behavior. SHA256 per file proves content match; the parser does not authenticate the publisher or execute a dependency protocol.

**PROPOSED.** Reuse the patterns, keeping separate models. An extension can contribute skills, but catalog, installed version, activation by organization and grants need their own records. Lack of activation must prevent operation. Do not reinterpret `skill_activations`, which measures AI matching, as marketplace install count.

## 3. Durable events exist; isolation between consumers has not yet

**CONFIRMED.** `event_log` loads organization, entity, payload and `consumed_by`; the dispatcher avoids consumers already registered in this list (`lib/event-log/dispatcher.ts:17`, `:81`). The drain has optimistic claim, stuck job recovery and retries (`lib/event-log/drain.ts:57`, `:116`, `:159`). This avoids starting a second bus unnecessarily.

However, the registry is global in memory, populated by static imports. The same key silently replaces a previous handler; consumers execute in sequence (`lib/event-log/dispatcher.ts:62`, `:88`; `lib/event-log/register-handlers.ts:27`). Retries, rescheduling, and terminal status belong to the event thread, not to an independent delivery by extension (`lib/event-log/drain.ts:125`).

There is a second distinction: facts without internal consumers, including `contact.updated` and `message.sent`, are born `done` by migration trigger 0239 (`supabase/migrations/20260912200000_0239_registro_nao_fica_pendente.sql:110`, `:146`). The drain only selects `pending` (`lib/event-log/drain.ts:100`). Registering an extension interested in these facts in the future is not enough to deliver them. Reopening the global state would not be neutral either: it would undo the existing separation between registration and queue.

**PROPOSED.** Use the core facts as the origin of a delivery for extensions, regardless of the state of the internal drain. This delivery needs namespaced identity, contract version, fixed executor version, receipt per consumer, limits, timeout, retry and visible diagnosis. Do not offer internal `registerHandler()` as a public SDK.

**Capture point to be evaluated:** an internal trigger `AFTER INSERT` on `event_log`, independently of `status`, with signature authorized by organization and type of event. Capturing only `emit_event()` would be incomplete: there is also `fn_log_event` and direct INSERT (`lib/agent-engine/agent/operator-turn.ts:637`; `lib/wacalls/events-bridge.ts:349`). The trigger would be revised core code, without HTTP, package scripts or extension execution.

To limit transactional cost, I prefer a short entry in the core outbox per eligible fact, containing the durable reference to the event and the review of signatures. A worker breaks this input into single receipts by event, subscription, and version; resumes by durable reading, with Realtime just to anticipate the observation. The revision preserves who was registered at the origin; grants and activation are rechecked before effect. Directly registering a signature receipt in the trigger is a simpler alternative, subject to a measured splitting limit and cost. Retention needs to preserve the necessary content until delivery is completed.

**Explicit Tradeoff:** Outbox recording participates in the trade transaction. SQL error, lock or excessive volume may delay or refuse core operation; Absence of HTTP avoids relying on remote availability, but does not eliminate this cost. Ratings, working limit and test under load are conditions, not assumed guarantees. Suppressing a trigger error and claiming guaranteed delivery would be false: continuing without a receipt would require proven reconciliation from `event_log`. An alternative without a trigger would also need this reconciliation, regardless of `pending`; a naive cursor by date may miss transactions that commit out of order.

Single receipt avoids duplicating the same local delivery, but does not promise external effect exactly once. Consumption admits repetition and requires idempotence in destiny. If an irreversible action received uncertain response, the correct state may require reconciliation before repeating. The current HTTP helper declares that it does not close the race between simultaneous requests (`lib/api/idempotency.ts:22`); It does not serve alone as an installation or financial operation lock.

**CONFIRMED.** Service work already has origin identity and revisions: `ServiceBoundary` links organization, contact, conversation and demand; rejects late work on service terminated or replaced (`lib/customer-service/fronteira.ts:1`, `:49`). Migration 0223 protects the source of operational events (`supabase/migrations/20260906030000_0223_origem_imutavel_do_evento.sql:26`). **PROPOSED:** extension events that cause actions on this journey must preserve this origin; do not reconstruct it by consulting “the current conversation” when executing.

## 4. Capabilities and interface offer ports, but still compiled

**CONFIRMED.** The MCP catalog separates handlers and presentation; declares stable name, risk, explanation, package and human constraint (`lib/mcp/tools/catalogo/tipos.ts:11`). The aggregator is static (`lib/mcp/tools/catalogo/index.ts:16`). The join rejects handler without presentation (`lib/mcp/tools/catalogo-servido.ts:42`), and agent publication validates IDs against the compiled list (`lib/ai/agents/validation.ts:91`).

The runtime selects authorized capabilities, applies role, scope, and funnels, and does not assemble human-only capabilities (`lib/ai/runtime/tools.ts:98`, `:233`). The bridge excludes alternative sending and handoff to preserve engine mechanisms (`lib/agent-engine/edge/crm/mcp-tools.ts:11`). Installing a module may not automatically insert it into all agent tools.

In the interface, sidebar, hubs and search derive from `NAV_CATALOG`; groups and destinations are static types (`lib/navigation/catalogo.ts:18`, `:105`). Link preference also validates destinations against this list and expressly states that hide menu neither authorizes nor prohibits actions (`lib/navigation/interface.ts:1`, `:6`). You cannot treat a new menu entry as safe activation.

**INFERRED.** Unzipping a folder with Next pages on the VPS does not automatically integrate these pages: the image runs the standalone build result (`Dockerfile:78`), and the CSS has declared build sources (`app/globals.css:10`).

**PROPOSED.** Create limited contribution points used by existing projections: hosted page, widget, contextual action, configuration, and AI capability. Maintain branding, language, accessibility, and navigation as host agreements. Declarative UI can be a first modality; JavaScript external requires its own isolation and visual contract. The choice must not imply arbitrary import of React within the main process.

## 5. Optional schema is a distribution change, not just a table change

**CONFIRMED.** The product promises complete MIT software, without a paid version (`VISION.md:59`). The distribution requires CI build, provenance, immutable version and update without manual editing on the VPS (`docs/doctrine/packaging.md:63`, `:94`, `:170`, `:207`). Product numbering responds to the effect on the operator, calculated by fragments (`docs/doctrine/versionamento.md:34`, `:119`). **PROPOSED:** distinguish product version, package version and extension contract version. Compatibility should not depend solely on comparing release numbers: it should check contracts, available capabilities and required schema, with explainable rejection before activation. There is no “compatible” version that eliminates the gates.

**CONFIRMED.** The doctrine requires versioned migration, idempotent appendix in the baseline and MANIFEST (`CLAUDE.md:419`). The installer applies baseline to the bench; the update also reapplies it, before swapping images (`hostgator-setup-kit/install.sh:1776`; `hostgator-setup-kit/update.sh:135`). In these investigated paths, the product does not have an operational executor of arbitrary migrations sent by catalog.

There is already a valuable frontier: the screen registers order, and the host agent pulls that order. What goes through the answer is “is there an update?” and the run identifier, not a shell command (`app/api/v1/system/agent/route.ts:4`, `:138`). The host chooses and executes its known `update.sh` (`hostgator-setup-kit/agent.sh:276`).

DDL uses `url_do_schema()`, which prefers the administrative connection and keeps fallback for old installations (`hostgator-setup-kit/_common.sh:433`). **Actual limit:** the administrative credential still reaches the app/worker for `env_file` in full; a test prohibits its use in code, but this is not isolation against third parties (`lib/env.ts:128`; `tests/unit/env-ddl-fora-do-app.test.ts:9`). This environment should not be inherited in an extension runtime.

**PROPOSED — first phase preserving the doctrine:** official pilots with relational data receive schema for the current triple. Tables can exist in the entire installation while the capacity remains offline in organizations that have not chosen it. This phase proves modularity and activation; should not be advertised as a schema-independent distribution. Queries, RLS, direct API access and scheduled jobs must respect activation; hiding the screen is not enough.

Financial, for example, needs its own entities and invariants: typed values, currency, relations, uniqueness and transactions. A universal JSON table is not a suitable substitute for escaping migrations; `CLAUDE.md:133` requires DIRC and `:156` prohibits JSON without central schema.

**PROPOSED — later evolution:** before independent optional DDL, create ADR that explicitly extends the packaging/migrations contract: delimited installer authority, revised and immutable artifacts, schema manifest, provenance, migrations book per module/installation, preconditions, recovery and fresh/update tests. The comparison must include isolated and governed relational schema in the installation versus the module's own storage, considering backup, queries, isolation and maintenance. Do not waive the current triple bill for calling the artifact a plugin; any change in responsibility must be approved and documented.

**Rollback does not mean undoing the database.** The agent returns known images (`hostgator-setup-kit/agent.sh:295`), preserving the schema already applied. Extensions need to declare compatibility between previous code, new code and data; prefer additive evolution, coexistence of versions and forward correction. Disabling preserves records and history. Deleting data is another operation, with explicit scope and responsibility.

The current `update.sh` turns unexpected SQL errors into a warning and continues (`hostgator-setup-kit/update.sh:151`). **PROPOSED:** a new manager cannot complete installation just because the script has finished: it must check schema post-conditions and usable state before activating the module. Server resources also enter into admission: app and worker have declared memory ceilings, respectively at `docker-compose.prod.yml:26` and `:70`; The capacity available for extensions was not measured.

## 6. The Living System also governs the marketplace and local operations

**CONFIRMED.** Doctrine requires entry, exit, visible record, port, configuration, continuity and return (`docs/doctrine/living-system.md:31`). There are concrete consumers to reuse: `audit()` writes `api_audit_log` (`lib/audit/index.ts:84`); activities have central vocabulary and appear in the inbox panel (`lib/leads/activity-vocabulary.ts:2`; `components/inbox/CRMSidePanel.tsx:777`). Technical record of installation and commercial activity are different information; one does not replace the other.

Channels already have a matrix of capabilities and adapters that refuse unknown providers (`lib/channels/types.ts:31`; `lib/channels/index.ts:14`). The doctrine preserves sending restrictions and requires an explicit reason when a gate does not apply (`docs/doctrine/restricao-de-canal.md:33`, `:81`). A niche extension must ask the core for actions while maintaining these guarantees.

In the community, current telemetry is consent for error reports, not installations/activity (`README.md:489`; `hostgator-setup-kit/install.sh:1417`). The manual requires declared fields, ability to turn off and aggregate returned to the public (`docs/doctrine/living-system/07-o-projeto-como-sistema.md:53`). **PROPOSED:** marketplace metrics require their own consent and contract; a pseudonymous identifier should not be advertised as guaranteed anonymity. Stars do not demonstrate use; downloads do not prove installation; absence of report does not prove abandonment.

**Proposed architectural priorities:** formalize extension registration and explicit activation; establish call boundaries without internal privileges; separate deliveries from events; prove a relational pilot by the current triple; only then enable independent executable distribution and DDL. For each failure, the administrator must see the reason, the work affected, and the path to fix. The subsequent proof must go through the screen, with two organizations, missing extension, conflict, interrupted update and preserved history after deactivation. None of these journeys were performed in this investigation.

## Playback commands

Queries to reproduce the investigation in the indicated worktree, without opening `.env*`, credentials or real data:

```bash
git rev-parse HEAD
git status --short
rg --files lib app workers supabase tests
rg -n 'registerHandler|consumed_by|status:|await handler' lib/event-log
rg -n 'loadSkills|skill_pointers|organization_id is null' lib/agent-engine/agent/skills.ts
rg -n 'VALID_TOOL_IDS|tool_ids' lib/ai/agents/validation.ts
rg -n 'NAV_CATALOG|destinos|canSee' lib/navigation
rg -n 'baseline.sql|url_do_schema|PREV_IMAGE|ROLLBACK_ARGS' hostgator-setup-kit/update.sh hostgator-setup-kit/agent.sh
rg -n 'SUPABASE_DB_ADMIN_URL' lib/env.ts tests/unit/env-ddl-fora-do-app.test.ts
rg -n 'fn_event_log_e_registro|trg_event_log_marca_registro' supabase/baseline.sql
nl -ba lib/mcp/types.ts
nl -ba app/api/v1/system/agent/route.ts
```
