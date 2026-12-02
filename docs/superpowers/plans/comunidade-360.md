# Comunidade 360 — full implementation

Authorization: user approved implementing the eight suggestions and associated defects, in subagent-driven mode. Base measurement: origin/main `4bc0fda4`, 2026-09-05. This plan does not authorize deployment or merge into production. The specification is the user's request and the results described below; the old report is hypothesis, not state authority.

| Associated order/defect | Tasks |
|---|---|
| Separate orgs + cache + true support | 1, 2 |
| Adequate interface per client | 3 |
| Royal closure | 4 |
| Sandbox / assisted / automatic | 9 |
| Responsible for number + capacity errors WAHA | 10 |
| Meet | 8 |
| Calendar sync and selection | 7 |
| Presence/no-show and coherent recovery | 6 |
| Actionable notice center | 5 |
| Cross-evidence and delivery | 11 |

## Global Constraints

- Preserve work from other sessions. I only work on worktree `/Users/rafaelmelgaco/wt/comunidade-360`, branch `feat/comunidade-360`.
- Read `CLAUDE.md` and `docs/doctrine/sistema-vivo.md`. Trusted Tenant, Explicit Filters, True RLS, Zod, Preserved RBAC/MFA, Audit, and Visible Failure Surface.
- Schema in triple: new migration + baseline idempotent appendix + MANIFEST, with DB types and tests. Installation and upgrade do not require manual editing.
- Reuse existing mechanisms. DIRC before creating fields. Do not extend authorization to implement presentation. Do not enter provider outside of `lib/channels/`.
- Visible functionality requires frontend journey, local evidence, journey map/architecture update, and `.changes/` snippet. Do not declare external proof from mock.
- One implementer at a time; research/preparation and reviewers can work independently. Each implementer self-reviews; another agent reviews specification and quality. No implementers create subagents.
- Full tests `pnpm test:unit` without filter before relevant PR, typecheck/lint/gates, `pnpm test:db` and E2E. Record full logs and distinguish previous failures. Do not repeat expensive checks without concrete change/risk.
- Each task must prove its journey and schema before starting a dependent; Task 11 integrates tests already carried out, it is not the first test. Controlled HTTP server proves transport and states, not Google consent nor delivered invitation.
- UI in clear Portuguese according to the design system. The watch requests confirmation of presence; does not prove absence. Sandbox does not produce real effects; draft approval does not mean independent human speech.

## Task 1: Create and switch organizations without orphans or stale data

Ownership: administrative tenant creation, reusable invitation, TenantSwitcher/administration port, setActiveOrg action and authenticated cache limit; corresponding tests/docs/map/fragment. Do not implement impersonation or interface profiling in this task.

Read `.superpowers/sdd/comunidade-360/audit-organizacoes.md` first when available. Inspect current implementation to preserve contracts.

Criteria:
1. Installation with an organization gives the platform admin a visible gateway to manage/create organizations; ordinary user does not gain platform administration.
2. Creation records the organization and the creator's admin membership atomically. No failure leaves an organization orphaned. `owner_email` generates a real invitation for a person responsible other than the creator; if it is the creator, do not duplicate membership/invitation.
3. No Resend, success shows copyable link and invitation validity; Email failure does not lose organization or promise delivery. Reuse canonical signature/opt-in/branding. Automatic test sending only to local receiver/box, never to a real person.
4. Validate input, duplicity, authentication, MFA/idempotence according to repo contracts. Audit represents creation and invitation without registering token.
5. Troca org only accepts active membership for normal browsing; Don't invent platform admin bypass. Check valid/active org, cookie UUID, visible error and audit successful switch.
6. Swap removes previous data immediately during transition and recreates/isolates cache and UI state per authenticated context (user+org), including old responses in flight. It is not enough to invalidate a query. Failed swap leaves shell asserting different org than data. Try A→B→A.
7. Real DB tests of atomic creation and isolation; action/invitation and E2E tests creation from a single org, accept invitation and inbox with distinguishable data in both orgs. Add specs to the CI according to existing rules. Update journey, map and `.changes/`.
8. Accepting invitation activates the invited organization, preserves the inviter and does not rewrite the membership role already active in the replay. Old invitation cannot restore downgraded/revoked privilege. Scope `support_readonly` does not create organizations. Transition solution supports complete navigation with visual blocking of data during exchange; does not require rewriting all query keys.

## Task 2: Administrative tracking with true scope

Ownership: impersonate cookie/start/end, required auth/org/RLS resolution and shell/banner; corresponding tests/docs. Depends on Task 1.

Signed cookie references the session; bank, authenticated user and auth.session_id determine the scope after validating actor, term, tenant and platform authority. Reads/server/client/realtime must agree. Monitoring cannot show B's banner with A's data nor provide permanent hidden access. Only explicit output restores context and eliminates cache; expiration/revocation blocks continuation to this exit. Preserve RLS; contract and matrix below determine the temporary grant and denial/revocation/MFA/expiration tests. Record start/end and administrative changes across the app surface attributed to the real actor. Prove via browser with A/B data.

Contract chosen after investigation: support grants TEMPORARY access to B for session Supabase authenticated, without permanent membership and without pretending another identity. It does not revoke pre-existing platform rights in A/C and does not promise to confine the entire JWT. Implement the alternative at `.superpowers/sdd/comunidade-360/design-suporte-alternativa.md`, not the global lockdown proposed before. `platform_support_sessions` call actor/auth.session_id/target/mode/TTL/return; cookie is reference/presentation, bank is authority. TTL ceiling in the body, current scope only reduces, expiration/revocation blocks operation in the app until explicit exit (does not restore A silently).

| Surface | full | support_readonly |
|---|---|---|
| RSC/API/app/realtime | context and queries explicitly B, admin support role | context B, compatible reading viewer; platform identity does not go over the mode |
| Writing API/Server Action/DML/RPC | B with real actor; auditing operations via the app's surface | rejected in B, including actor who already had membership admin B |
| Pre-existing A/C rights outside of the support app | preserved | preserved; they are not a new grant nor a promise of confinement |
| Another actor's worker/cron | normal operation of the org continues | observer does not freeze real service |
| Expired/revoked | app requires exit; virtual grant disappears | app requires exit; no write B until exit |

`fn_user_org_ids` joins real memberships to the temporary target; `fn_user_role_in_org` applies mode in B. Fences DML AS RESTRICTIVE by catalog and guards write definers (`emit_event`, `fn_log_event`, `fn_conversation_assign`, `fn_mesclar_contatos`, confirm applied catalog). Shared server guards cover service role and Server Actions, including B administration. Readonly does not mark-read/heartbeat/send when opening conversation. Full does not make attendant support eligible. Start/end use Task1's transition guard and notify other tabs of the same login. Authenticated context-derived audit preserves actor and target; do not assign cron to the observer. Try DB with/without membership B, distinct session_id, demoted mode and all the aforementioned writing paths; browser starts B, reads B, full edits B, readonly refuses, ends returns A. Readonly does not promise access to pages that the viewer can no longer consult.

Catalog gate query `pg_proc`/`has_function_privilege` on the applied database: four names are current expectation, not eternal allowlist. `fn_support_write_allowed(B)` denies up to `ended_at` in invalid session, even when actor has real admin membership B. Output validates only the authenticated identity and ownership of the support session itself, without requiring platform-admin to still be active or valid TTL. The promised audit is that of the app's surface operations; do not offer new generic SQL/DML editor nor claim that RLS is raw write auditing. Pre-existing platform DML rights remain outside this promise, and new full virtual grants must have their operations exposed by audited handlers.

OAuth Callbacks that return without the SameSite=Strict JWT must load auth.session_id into the new signed state and revalidate the support session before writing. Legacy state without session proof maintains normal flow when there is no actor/target restriction; if it can cross read-only/expired support, recoverable refusal prompts to restart from the screen. Do not assume that absence of the field removes the restriction. Later Google tasks preserve this contract.

During active support, the target's incomplete initial configuration does not redirect to the wizard: the accompanying app remains with banner/exit. Direct access to the wizard in this context returns to the app. This does not change onboarded_at nor the flow of the common member. Test incomplete target in full and readonly, two tabs from the same session at input/output and transport with local receiver and positive control.

## Task 3: Configurable interface per member and invitation

Ownership: registration navigation and consumers sidebar/hubs/command menu, types/context membership, team management/invitation/acceptance; schema/tests/docs. Depends Task 1; consumes effective context from Task 2 when integrated.

Separate role configuration: full/simplified profile and clear selection of visible resources, using IDs registry canonicals and central schema. Persist choice before accepting invitation and when editing member. Do not block URL/API because it is hidden or allow resources prohibited by RBAC. Include secondary navigation/shortcuts/search; ensure recoverable implementer exit, team/profile, and administration. Configure responsible organization/invitation creation when applicable. Test two members with the same role and different presentation, update and acceptance.

Initial simplified preset: Inbox, Calendar, Contacts, Funnels, Tasks and Connections/WhatsApp, always intersected with the existing RBAC; IDs are the actual canonical destinations. Connections allows the authorized customer to rescan QR without exposing all technical navigation. Granular selection can remove it. Full profile remains backwards compatible default; Do not create parallel connection screen or extend permissions.

## Task 4: Closing, reopening and service memory

Ownership: ingestion and demand/conversation lifecycle, checkpoint/prompt memory and inbox surface; schema/tests/docs.

Closing conversation ends service on that channel and preserves history; closing demand is a separate command, with an explicit outcome and expected review. New valid message reopens conversation and enters the appropriate queue with new visible/closable demand. Do not reopen due to duplicates/historical events/status or own message. Idempotent and concurrent reopening. Separate useful facts from pending contact/closed service summary using existing structure when possible; new shift receives explicit closure, without treating old matters as pending. Surface to the human to understand current memory/service. Preserve LGPD, opt-out and handoff. DB test + journey close→new contact→reply→close.

Contrato: closing conversation closes that service/channel, does not invent a resolved outcome of the shared demand. UI offers to end demand with an explicit outcome of the existing vocabulary and expected revision; action affects only chosen demand. Open demand on other channels remains until explicit command. The last closed conversation with no outcome leaves the next step visible instead of inventing a resolution. New inbound after closure creates/reuses open demand under lock; delayed event prior to closure does not reopen. Working memory boundary references current demand; durable notes remain separate.

Design revised in `.superpowers/sdd/comunidade-360/task-4-design-review.md`: reuse open demand only when linked to the current conversation and review; re-entry after closure creates new demand, without choosing another subject of contact based on recency. Existing shared links remain historical and demands from other channels are not terminated. A canonical input DB operation, called by the persisted message trigger, and the close commands serialize by the same org+contact transactional lock, before changing conversation/demand, with monotonic review and CAS. Check all real triggers/callers to maintain order and prove concurrency with deterministic final state.

Jobs capture immutable conversation/demand boundary; reliable reader and pure comparator revalidate it before mutable tool and canonical sending. Closing/reopening permanently invalidates old work. Effect already accepted by transport is not recoverable: do not promise to undo shipping that started before closing. Current context only contains messages/checkpoint/next_action from the current border; lead_notes preserves durable facts. Previous history can show final outcome/summary without to-do lists. Use existing panel for memory and outcome, without new ticket system or rewriting of historical readers with no effects.

Origin of returns: job continuation, case or silence inherits the demonstrable boundary; cron, retry and flow node never recapture it on fire. New authorized decisions (command MCP off-execution, human sign-up, reception rule/event, and reactivation human acceptance) select/create/reopen the conversation atomically at the source and capture the new boundary; open conversation without demand accepts zero demand, without inventing a topic. Proposing reactivation does not authorize shipping. Persist conversation/border on return and registration that issues jobs; resolve channel by captured conversation. Legacy without demonstrable origin ends obsolete with a recoverable reason, without renewing authority. Map of callers at `.superpowers/sdd/comunidade-360/mapa-origens-retorno.md`; limit changes to affected operational paths, without blanket rewrites of independent campaigns.

Multi-consumer events preserve a single source-per-destination resolution: `lead.stage_changed` automation and follow-up trigger reuse an internal receipt linked to the event and channel session, created atomically with authorized start and revalidated on each use. Retry does not open new service. The receipt is written only by internal RPC, not by client payload or metadata; Authenticated issuers cannot forge source reserved fields. Its retention follows the existing event, without new cron or engine. Commands observe the default channels and destination in the source; an explicitly configured session uses your own observation, including proven absence of conversation. Actions already configured for different numbers remain valid. Continuation remains tied to the original conversation and never changes channels to escape a decline. Derived effects maintain an internal reference to the originating event and to the same receipts by destination; a purely CRM action does not need to open a conversation. Resolving the reference requires coherent organization/contact and rejects cycles or missing origin, without considering a new service as an alternative. Public events cannot be presented as internal reception of a message.

## Task 5: Notice center with destination

Ownership: validated target projection and Central UI, contracts refs, tests/docs.

All notice types that have browsable context provide human-readable action for existing target. Validate ref_kind/ref_id by catalog, preserve authorization and org. Invalid/removed ref does not produce silent broken link. Non-reference types have useful guidance/configuration context. Opening context does not resolve warning automatically. Prove warning→context→return/resolution.

Validating organization and role does not replace per-record visibility: conversations and deals have assignment RLS (`fn_can_view_conversation`/`fn_can_view_lead`). Resolve targets by queries authenticated under this RLS, in batch and with an explicit filter from the active organization, or by equivalent canonical guard; The notice listing admin client does not authorize opening all of the org's records. Also show a warning that points to another attendant's conversation in the same organization with own/own_and_unassigned mode: without improper link and without extending permission. Do not create a copy of the visibility rules in the navigation catalog.

Revised authentication preparation in `.superpowers/sdd/comunidade-360/task-5-auth-contract.md`: keep the current cookie contract, without inventing REST bearer. Channel template review targets belong in Connections (actual subtab), never in the `/app/templates` quick response collection. Choose only context supported by the reference/producer; without unambiguous reference, use honest general guidance.

## Task 6: Linked agenda, attendance confirmation and coherent follow-up

Ownership: human agenda link contact/conversation, outcome/presence and worker clock, follow-up guards/Radar/warnings; schema/tests/docs. It depends Tasks 4–5.

Human scheduling links contact and optional conversation with tenant validation. Register attended/absent/canceled with real actor and timeline. Worker after hours+configurable tolerance requests human confirmation with deduplicated notice; Absence of marking is not an automatic no-show. Confirming an absence can trigger recovery in the follow-up, configurable and idempotent; reschedule/cancel/inbound cancels stale recovery. Future consultation and live situations hold a silent charge when scheduling and sending; Radar explains protection. Events have consumers. Prove controlled clock, competition, update and isolation.

Source contract: human operator can confirm; explicit statement from the contact itself can be recorded with reference to the reliable inbound message, maintaining authorship/source. Model does not gain self-authorization boolean: silence or inference only proposes confirmation. Cancellation declared by the contact maintains the existing operational path. No-show is not inferred by time. A shared decision to protect returns motive/commitment/reevaluation; sweep, submission of existing entries and Radar consume it. Failure to read delays charging with diagnosis. Reminder and link delivery are not silent charges.

Concrete preparation at `.superpowers/sdd/comunidade-360/design-presenca-followup.md`. Execution decisions: request confirmation by default at `ends_at + 10 minutos`; protect billing for unknown presence until `ends_at + 24 horas`. Both are organization configurations with central schema and editing by management, without new env. After the horizon, keep pending escalation visible on the Central/Radar and only release the exceptional silence protection: never infer a fault or initiate recovery due to timeout. Other living commitments still protect. The operator maintains the existing possibility of recording an outcome after the start, including actual early termination; confirmation is explicit and audited, not clock inference.

Free text of the contact can be evidence linked to the message and validated by human. Tool without internal proof and deterministic meaning proposes confirmation, does not record the fact. Do not create a new semantic presence classifier, public endpoint, or token in this task. If another follow-up occupies the contact, do not replace it: record recovery not initiated with visible reason and human action. Do not leave a hidden recovery queue waiting for a vacancy. Binding/idempotence by commit+revision prevents late retry from starting recovery after the other flow has finished.

Also apply protection and current boundaries to inline sending in `lib/followup/enviar-texto-fixo.ts`, callbacks and retries, in addition to sweep/daemon and Radar/score. Postponement is not successful sending: preserve node and reschedule with a finite deadline, without callback sent by queued/failed result. Billing source/reminder/link is trusted internal context, never public flag that bypasses guard.

In human reading of Radar, also preserve visibility per record: the current route uses admin and ignores business attribution. When integrating agenda protection, pass the reader authenticated under RLS to consult the screen, with an explicit organization filter; internal executions maintain their own context. Do not duplicate ownership in TypeScript. Prove agent in own/own_and_unassigned without business from another agent and support according to effective role. Preparation in `.superpowers/sdd/comunidade-360/task-6-radar-auth.md`: demands have org-flat RLS; for agent, validate links with leads or conversations that the same session can read, in batch, before counting. Consult the IDs of candidates under RLS, without confusing the limited pool of classified businesses with the entire authorized set. Preserve org-wide reading of manager/admin and internal context; Do not create a new general demand policy at this stage.

Invalidation contract by return: reuse the private receipt of the recovery decision, without parallel counter by contact. Inbound new certificate, under the organization/contact mutex, registers obsolete decision if the consumer has not yet started or invalidates the existing decision preserving its history and canceling the registration, including paused. Do not use `messages.created_at` as certification order: `now()` precedes the acquisition of the mutex. Compare the external timestamp with the beginning of the second of the outcome; distinct messages in the same second count, replay of the same identity does not duplicate, and clutter between subsequent responses does not keep recovery alive. Without external timestamp, ingestion fallback does not distinguish history from current message; document this limitation. Consumer and final shipping consult invalidation; an obsolete decision never authorizes a new beginning.

## Task 7: Calendar selection and synchronization Google complete

Ownership: adapter Google calendar, source/destination selection UI settings, sync events and calendar contracts; tests/docs.

Check official documentation before changing external API. List calendars with permissions, select busy sources, and a writable destination. Preserve main as compatible standard. Use existing is_destination; validate choice on the server. Sync round trip handles creation/editing/cancellation as per documented authority, without loop/duplicate, with stable IDs, pagination/sync tokens and 410 recovery when applicable. Read-only calendar does not receive writing. Changing destinations does not duplicate or lose commitments already associated. UI shows status/error/last sync and retry. Test adapter for HTTP receiver and local UX; Real Google validation only if test credentials available.

Contrato: published identity is `(organization_id, google_connection_id, google_calendar_id, google_event_id)` and is in the appointment; new destination only affects new posts. CRM is the authority for contact/conversation/type/outcome and Google never deletes these links. Linked event remote schedule/cancellation can update CRM when there is no local review pending; if both have changed since synchronized checkpoint, preserve both as visible conflict for explicit operator choice, without silent last-write-wins. Conditional writing etag/version and local CAS do not miss concurrent editing. External recurring are instances of occupation, without condensing series into a commitment; CRM series creation/editing is not capable of this task. Minimum cancellation is resolved by identity before anti-echo.

Executable design in `.superpowers/sdd/comunidade-360/design-sync-google.md`: an effective destination per user between their connections, without transferring old publications; Existing crons as executors with common claim per appointment and calendar checkpoint surrounded by claim, without new engine. Reuse domain review from Task6, separate review from publishable projection; sync/Meet metadata does not generate rescheduling or push. Correct incremental pagination by keeping the same syncToken on all pages and checkpoint only after full application; Deselecting origin removes its occupation from both the grid and the timetable query, preserving reconciliation of old links.

Shared base/local/remote comparison covers schedule and cancellation. Existing outbound fields maintain normalized checkpoints of local intent and remote writing to send only groups changed locally: changing time in CRM preserves title changed in Google, without importing title or generating permanent conflict. A local intent that would replace remote change in these groups requires explicit decision and current etag; do not create editor or inbound synchronization of titles/guests. Do not globally block scheduling outside the current cache window: renew the window periodically with a resumable cursor and report partial coverage/freshness in the existing flow; New coverage is only valid after complete application.

## Task 8: Google Meet for scheduling and service

Ownership: conference Google via adapter/worker, meeting_url/state, detail agenda/result tool and delivery to customer service; tests/docs. Depends on Task 7.

Request conferenceData with requestId stable and track pending/success/failure by durable worker. Write returned link to correct org/commitment; retries do not create duplicate rooms/events. Guest and existing sendUpdates preserved. Link available in the UI, tool return/agent continuity and sending flow consented to the service; Never promise a link before it exists. Visible failure with retry; cancellation/interruption invalidates pending effect. Test controlled real HTTP, asynchronous states, duplicates, and isolation.

Staging in `.superpowers/sdd/comunidade-360/design-meet.md`: use the same publish executor and identity/claim as Task7. Delivery intention arises from the authorized booking operation with a coherent internal context or from explicit human choice; Don't use semantic/Boolean inference from the model as proof. Save original references and border, not duplicate URL/body in jobs. An automatic or transactional button-authorized delivery does not simulate independent human speech or enforce its muting; audit preserves applicant. New human attempt creates new intention; old work never re-anchors in the reopened service. Only extend existing consumer/ledger when necessary, without LLM to send deterministic link. New material and persistence of results follow existing anonymization and concurrent invalidation proof.

## Task 9: Agent autonomy and reliable sandbox

Ownership: lifecycle agente/publish/pause, motor compartilhado e sandbox boundary, rascunhos assistidos/approve/reject/edit e UI; schema/tests/docs. Depende Task 4 e integra ferramentas agenda atuais.

Pausing does not destroy publication and allows assistance. Assisted/automatic operation selector and test clearly available before publishing; Test mode never serves real channel. Sandbox uses same core/config/RAG/gates applicable with simulation adapters; explain simulated restrictions. Assisted automatically generates suggestions via inbound using real knowledge/context and safe reading tools; Writing effects do not occur before appropriate authorization. Human edit/approve/reject, with structured and consumer feedback. Draft becomes obsolete after message/context/mode/assignment changes and revalidates gates on submission. Authenticated approval does not apply independent human speech muting, does not allow public bypass. Atomic claim prevents double approval/submission. Visible and recoverable failures. Self preserves governance. Test isolation, pause, in-flight transition, obsolescence and sequence of two approvals.

Approving speech only authorizes sending the speech. Writing operation is a separate proposal and never an implicit effect of textual approval; can direct the human to existing canonical action. Sandbox simulates mutations with proposal registration, without creating MCP credentials with writing power in production.

Also reconcile the `rag_bot` productive legacy that today records `sending` and emits `message.send_requested` without a consumer. Reuse the canonical recipe for onboarding configuration/publication, preserving prompt/RAG and validating channel, model and credential; do not grant tools or pipelines by inference. Idempotent and recoverable migration via agent screen, with explicit choice when there is ambiguity and without overwriting/publishing existing human draft. The engine becomes the sole executor of the response. Without sufficient configuration, show cause and remedial action, no fictitious message or “on air” status. No new parallel consumers to carry the legacy response. Concrete preparation in `.superpowers/sdd/comunidade-360/design-autonomia.md`, section 8, which replaces the postponement proposed in section 7.

## Task 10: Routing by number and installation compatibility

Ownership: routing worker/policies receiver channel/UI connections/routers, adapter WAHA errors/capabilities and packaging; schema/tests/docs.

Receiver number selects configured responsible/group/policy, with explicit fallback by availability/capacity and visible queue; Do not forward another broker silently if configuration restricts it. Membership/revocation/scope checked in claim. No configuration preserves current rotation. Response leaves source channel. Server that refuses multiple sessions gives useful error when creating; do not infer this limit from the Core label alone. 409/422 only accepted if correct existing session and post-operation condition have been confirmed. Do not republish licensed WAHA or require unlicensed Plus in the kit. Visible capability check and honest and compatible docs/defaults update. Test DB two unavailable numbers/attendants, UI configuration and real local HTTP receiver/provider available.

Chosen scope: channel↔responsible relational link, without new CRUD of fallback groups/chain. Preserved global capacity/journey, rotation per channel. Without eligible guardian: queue + actionable warning + durable retry/reactivation when eligibility returns. Explicit configuration limits the list; absence of configuration preserves legacy policy. Deploy in two reviewable commits: distribution by channel; capacity/errors WAHA and kit documentation. Preserve existing installation and multiple numbers when upstream supports them, without artificial limits per tier or licensing/republishing due to the project.

Premise corrected by proof: `.superpowers/sdd/comunidade-360/qa-waha-core.md` registers the fixed tag `2026.7.2 CORE/NOWEB` creating/starting two simultaneous sessions up to `SCAN_QR_CODE`; there was no pairing/sending nor two WORKING accounts proven. The [official announcement dated 06/21/2026](https://waha.devlike.pro/blog/waha-2026-6/) informs that Plus resources, including multiple sessions, have been in the public eye since `2026.6.1`. Therefore, do not create a ceiling on a number based on CORE nor require the purchase of Plus for this tag. Fix obsolete factual statements in CLAUDE/AGENTS docs/doctrine in compatibility commit, preserving fixed upstream references and old version contracts. The probe measured create duplicity as 422, invalid payload400 and repeated start201; no natural409 was observed. Classification+postcondition checking remains mandatory, without turning unknown codes into success.

Executable staging at `.superpowers/sdd/comunidade-360/design-roteamento.md`: absence of policy maintains legacy, empty existing policy maintains constraint and queue. The shared loader receives explicit channel context for distribution/handoff; global queue summary continues observational. Automatic claim composes with Task4 service mutex, revalidates membership/list/capacity and preserves the current human override. Alternative channels with a valid session continue to be served. Main UI shows status and next step in simple language; version/engine/tier are in diagnostics. Connection states use existing vocabulary.

## Task 11: Integration and final exam

Ownership: reconciliation of contracts/docs/CI/coverage and corrections highlighted, independent review.

Run complete unit suite, typecheck/lint/channels/role, baseline install+update/invariants, shell if packaging and production build. Journeys via browser against your own fresh database: creation and invitation without Resend; A/B isolation and monitoring; menus; closure; assistance/sandbox; agenda/presence/Meet; routing. Record separate real Google/WhatsApp limitations. Complete branch review with diff and ledger. Prepare reviewable commits/PR without merge/deploy. Do not declare completed what has not been proven.
