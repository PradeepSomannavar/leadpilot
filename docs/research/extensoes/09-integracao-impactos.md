# Milestone 2 — what will be impacted

Informed reference: the PR branch #1016, commit `b3a056b85`, incorporating `origin/main` `60079eb5`. Investigation by code reading on 14/Sep/2026; did not run SQL, services, tests or journeys. `CONFIRMADO` below means observed in code, not behavior measured in this round.

## Border approved

**CONFIRMED — contract:** PROG-017 §§4–8 separates instance installation, activation/configuration by organization and actor authority. Declarative package does not execute external JS/SQL; the host renders known contributions. PROG-018, milestone 2, requires a separate catalog, package actually downloaded, use in A without changing B, deactivation and recovery via the screen, without rebuilding the CRM. It does not authorize the extraction of features already delivered.

**INFERRED:** the first increment can add navigation/typed content without creating domain tables, AI tools, event consumer or executor. Still needs its own durable state and backend verification; hiding a card is not the same as disabling an ability.

## State, schema, RLS and authority

| Layer | CONFIRMED in repository | PROPOSAL for the first integration |
|---|---|---|
| Instance | Migration `20260728130000_0089_system_self_update.sql`: `system_version`/`system_update_runs` do not have `organization_id`; have RLS enabled and no policy. `tests/invariants/system-self-update.test.ts` covers these tables by name. | New record of admitted package: identity, version/digest, validated manifest and installation status. Separate from the CRM update record; deny direct tenant access and provide minimum authorized projection. |
| Organization | `organizations`, `user_organizations` and helpers `fn_user_org_ids()`/`fn_user_role_in_org()` are the canonical sources. `requireRole` checks the effective role at the bank again. | Activation/configuration with FK for organization and installation, link uniqueness and review. Reading a member does not authorize changing activation/granting. Policies/RPC must require the same role as the backend. |
| Install | `lib/auth/requirePlatformAdmin.ts` is a page guard with redirects; `app/api/v1/system/update/route.ts` uses `loadAuthUser`, checks `is_platform_admin` and `requireSupportWrite`. | Installation requires platform authority as per PROG-017. API responds `fail/ok`, without blindly reusing a redirect guard; preserve support locks and relevant session/MFA policy. |
| Activate/use | `lib/auth/require-role.ts` resolves org of the validated cookie, never the body; compares the paper via RPC. `lib/auth/server.ts` distinguishes link, active org, and supporting context. | Activation/configuration by the organization’s admin; Use respects existing destination authorization. Do not enable `allowPlatformAdmin` indiscriminately or treat visual preference as a concession. |
| Direct access | Session client at `lib/supabase/server.ts`; admin at `lib/supabase/admin.ts` bypassa RLS. Reading policies can allow all orgs from the same user. | Explicitly filter the active org even with RLS; prove JWT of A against B and user member of both. Service role cannot trust `organization_id` sent in the payload. |
| Recovery | `system_update_runs` demonstrates step recording; partial index and abandoned run handling have their own proof. It is not a generic extension installer. | Operation persisted with step, sanitized error and next step, uniqueness/idempotency in the database. Do not call installation completed before the postcondition; retain metadata after deactivation. |

**PROPOSED — without premature DDL:** maintain installation, link by organization and operations as distinct responsibilities; final names/types depend on the installation contract. Manifest is validated configuration, not source to run DDL. Do not reuse `organizations.settings` as an unrestricted deposit that any broad settings mutation can activate.

**CONFIRMED — schema delivery:** CLAUDE/AGENTS require new migration + idempotent appendix on `supabase/baseline.sql` + `supabase/migrations/MANIFEST.md`; `lib/database.types.ts` is generated. Optional package does not eliminate this obligation for framework tables delivered by CRM. Do not edit old migration.

### Where the gates need to follow the migration itself

- **CONFIRMED:** `tests/invariants/rls-completude-varredura.test.ts:371` requires that every table with `organization_id` has proof in `TABLES` of `rls-isolation.test.ts` or in `PROVA_PROPRIA`, citing behavioral proof. **PROPOSED:** include the new activation table in the same migration commit; do not increase `DEBITO_CONHECIDO`.
- **INFERRED:** generic cross-tenant read template is insufficient for administrative activation/leases. Create your own proof with positive admin controls and negative viewer/agent controls, another tenant, direct change and outdated review. The policy must fail if sabotaged, not just exist in the catalog.
- **CONFIRMED:** census by `organization_id` does not reach instance tables; the update test only enumerates two old tables. **PROPOSED:** specific test for new installation/operation tables, grants, deny-all to the tenant and impossibility of installing directly via PostgREST.
- **CONFIRMED:** `tests/invariants/hardening-definer-varredura.test.ts` controls function exposure. **PROPOSED:** any new RPC needs `PUBLIC` and `anon` revokes, minimum grants, `search_path` closed and internal authorization; register the actual call site when `authenticated` needs to perform a volatile define.
- **CONFIRMED:** `tests/unit/manifest-x-migrations.test.ts` controls MANIFEST/numbering and `apendice-do-baseline-nao-diverge-da-cadeia.test.ts` controls parity. **PROPOSED:** add to the existing set of baseline install/update tests, uniqueness of installation/link/operation and resumption, without treating fixture `bench_state` as a publishable migration.

## Navigation and contribution: existing consumers

**CONFIRMED:** `lib/navigation/catalogo.ts` contains `NAV_CATALOG`; `registry.ts` derives icons, sidebar, hubs and search. `interface.ts:7` validates destinations by enum from this static list; `lerInterface` eliminates unknown destinations. Therefore, just writing a URL external to the catalog in JSON does not make it an accepted destination.

**CONFIRMED:** `components/shell/NavHub.tsx` consumes `hubSections`; `app/app/crm/page.tsx` resolves user/org and passes role and preferences to the hub. `Sidebar.tsx`, `MobileSidebar.tsx` and `CommandPalette.tsx` are navigation consumers. There is no generic package contribution point in these read contracts.

**PROPOSED:** a single typed point of cards/extension content in the CRM hub, resolved on the server by installing and activating the org. Preserve static catalog and current preferences; if there is a dynamic destination, explicitly compose its identity and eligibility in the resolver, without expanding the allowlist to accept any href. The package references supported internal destinations by ID, never HTML, expression, script, React component, or arbitrary URL.

**CONFIRMED — gate:** `tests/unit/navegacao-completude.test.ts` enumerates static pages and ignores `[id]` segments. **PROPOSED:** register the static management screen in `NAV_CATALOG`, or justify real alternative port; add proof of listing that opens dynamic detail and resolution of non-existent/inactive package. A route `[id]` passing this test does not prove that it has a port.

**INFERRED:** activation and link preference need to reconcile in exchange for org, reload and old tabs; A's state cannot be in B's cache. The extension point must compose with tag/language resolution at `app/app/layout.tsx`, without overwriting global tokens, installation tag, or essential ports.

## Shortest actual journey suggested

**PROPOSED:** declarative guidance package with an “Organize tasks” card in the CRM hub and its own short content, with an action typed for the existing destination `/app/tasks`. This is new content installed after the build; does not make Tasks dependent on the extension nor extract its implementation. The title is an example of a product fixture, not an approved business rule.

1. Installation owner queries the separate test catalog and installs an immutable version actually served by it; screen confirms version/digest and persisted result.
2. Admin of A activates and configures only the supported presentation. A's hub shows the contribution; B, in another session, does not show. Viewer/agent cannot install/activate via screen or direct API.
3. In A, person opens the extension's content and uses their action to reach the Tasks screen; creates/completes a synthetic task using the existing form, with the usual authorization. This proves an operational consumer beyond installation.
4. Admin deactivates; contribution and specific entry disappear, direct access to inactive content is refused or shows status without allowing use. The Tasks screen and data already created continue to be available in the normal way.
5. Reactivate recovers configuration supported by the screen; B remains intact. Reloading, switching A/B and resuming another tab does not restore the old incorrect state.

**CONFIRMED — effect already implemented:** `app/app/tasks/page.tsx` allows reading and enables editing from the agent; `TarefasClient` uses `hooks/tasks/useTasks.ts`. `app/api/v1/tasks/route.ts` requires viewer for GET, agent for POST, validates Zod and filters `crm_tasks.organization_id`; mutation records activity by `lib/tarefas/atividade.ts` and audit. Do not add parallel business API.

**LIMIT:** card/tab opening task proves declarative distribution, activation and navigation integration. Does not test widgets with arbitrary queries, new functional capabilities, AI, isolated code, per-package schema or public marketplace. If the pilot expectation requires vivid summary of tasks, this is an explicit increment of the reading contract; do not call a list limited to 500 rows total count.

## Audit, privacy and history

**CONFIRMED:** `lib/audit/index.ts` writes `api_audit_log`; `lib/audit/actions.ts` is unique vocabulary, consumed by filters. `app/api/v1/audit/route.ts` limits the active org; administrative panel has its own filter at `app/api/v1/admin/audit/route.ts`. Audit failure does not block the mutation, so audit alone does not serve as a receipt for installation.

**PROPOSED:** add stable actions for installation, activation, configuration and deactivation, with resource ID UUID and minimal metadata (version/digest/result), without raw package, secrets or contact data. Register instance action with platform scope and organization action with corresponding org. Show history of operations in management and reuse existing Task audits; Do not generate a copy of your content in the extension's receipts.

**CONFIRMED:** `collectExportData` in `lib/lgpd/export-collector.ts` lists sources, including `crm_tasks`; `lib/lgpd/redact-cascade.ts` calls the canonical RPC, and `lib/lgpd/cascata.ts` completes redactions. Gate `lgpd-cascata-alcanca-quem-guarda-pessoa.test.ts` finds FK for contacts + personal column names; Generic JSON without this link may be left out of the census.

**PROPOSED:** the first manifest/configuration only supports presentation content, without contact data and without copying tasks. Retention of installation, configuration, and operations state must survive decommissioning; Removing the package does not erase the canonical business data. If personal fields, contact references, or execution payloads are allowed, the data contract, inventory, export, anonymization, and gates must evolve in the same increment. Do not assert compliance just because the new table did not appear in the current census.

## Two Organization Fixtures and Future Proof

- **CONFIRMED:** `scripts/seed-e2e-tenant-b.ts` creates B with its own user and active scenario to test isolation between sessions; `scripts/seed-e2e-duas-organizacoes.ts` creates the other case: the same user, member of A and B, with different data. These are complementary scenarios, not substitutes.
- **CONFIRMED:** `tests/e2e/interface-por-vinculo.spec.ts` creates isolated users/orgs and separate browser contexts; demonstrates visible personalization, direct access, context switching, and cleanup. `tests/invariants/rls-isolation.test.ts` has A/B seeds and execution as `authenticated` with JWT, useful for bank gate.
- **PROPOSED:** create the pilot's own fixture with exclusive names, without competing for slugs from other seeds; combine platform/admin/agent/viewer, separate A/B and member of the two. The catalog must provide the real package without network interception simulating download; synthetic data only.
- **CONFIRMED:** `.github/workflows/e2e.yml` selects specs explicitly; `tests/unit/e2e-cobertura-completa.test.ts` saves the inclusion. **PROPOSED:** add the journey to the selection and `docs/testing/user-journey-map.md`, with screenshot/trace, refusals via API and reading of the persisted effect.

## Closing the cutout

**PROPOSED — concrete link:** catalog → admission/local state → link from A → CRM hub → installed content → existing tasks; operation/error → management screen → correction/resume → new resolution. Invalid configuration or incomplete download must have a reason and next step, without partial activation. Register the edges on the architecture map when the part exists.

**Limits of this investigation:** read-only and this report; no services, SQL, fixtures or tests were run. Did not read `.env`, credential files or CRED. The choice of card is a technical recommendation to reduce the pilot, subject to the final contract; it is not evidence of installed functionality. The schema-independent physical profile remains outside this milestone.
