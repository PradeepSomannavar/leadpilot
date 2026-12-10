# Agency-run organizations

## Scope and target

**Optional installation module, switched off at the factory** (doc 321, alternative 1A): `agencias` to `lib/installation/modules.ts`, switch `MODULO_AGENCIAS` to `platform_config`, connected to `/admin/sistema`. When turned off, the routes `/api/v1/agencia/*` and `/api/v1/admin/tenants/[id]/agencia` respond 404, the screens and the card disappear, and the database ignores the branch sessions (`fn_agencias_ligado()`, migration 9379, within `fn_agencia_pode_gerir`, `fn_agencia_autoridade` and `fn_support_context`): no branch policy grants access. Connected, each agency is still enabled one by one in the company panel. Without enabling agency, organizations continue to use their direct links and existing global management. Initial contribution basis: `25102672f3082928369db90ed82838d6ea630fc9`; Check for updates before publishing.

Agency authorization is independent of the commercial plan. The global administrator configures the enabling, limiting and inclusion of clients in the agency's commercial agreement, both when creating and editing an organization. The agency does not change these authorizations.

## Uso

1. In global administration, enable the management of client organizations and define the quota.
2. The direct agency administrator uses “Manage Organizations” in the top selector, or the “Client Organizations” card in Settings.
3. Create customer by entering name and identifier. The created organization is a normal tenant with its own data; is not a B2B company.
4. “Open organization” initiates delegation linked to the authenticated person and session. The application banner identifies the delegation and allows “Return to agency”.
5. Use the customer's existing screens for your operation. The real identity of the operator remains in the audit.

## Authority and isolation

Only direct membership `admin`, accepted and not revoked, from a qualified and active agency can create and open clients. Employees with a lesser role do not receive this authority. No permanent membership or line in `platform_admins` is created for the operator.

`requireAgencia` reuses `requireRole`; as RPCs revalidate the authenticated user. `fn_support_context` preserves global tracking and adds agency context with `agency_id`. Existing paper/RLS helpers consume this context. The session lasts up to one hour and loses authority if agency, bond, client, authentication, or MFA stops allowing access. Termination remains permitted after revocation.

The audit preserves `actor_user_id`, client, agency and delegated session, including in the callback OAuth without a cookie with a validated state identity. Agency delegation is not registered as global administrator action. After leaving, a legitimate direct link continues to be valid with its own role.

Creating invitations, changing memberships and issuing permanent tokens through delegated access are blocked in this first section. There is guard on the effect routes and triggers in the database to prevent bypassing by PostgREST. Acceptance of an existing invitation requires leaving the delegation. The detailed permissions editor by role and revocable delegated credentials are for another step. The customer brand continues to use the resolver per organization; delegation does not change the global brand.

## Creation, quota and lifecycle

`agencia_configuracoes` holds the authorization protected. `agencia_clientes` links each client to a single agency. `agencia_sessoes` records the delegation; `agencia_criacoes` stores the idempotent receipt by agency, person and key.

The creation RPC validates name, identifier, actor and MFA, locks the configuration and creates organization, link and receipt in the same transaction. The hierarchy trigger serializes the changes and checks the quota. No two competing creations occupy the same last spot. Repeating the same key and order returns the created organization; divergent request is refused.

Suspended organizations count. Reducing the quota below usage preserves data and blocks new creations. Disabling or suspending the agency revokes its delegation, without automatically suspending clients. Delete agency with clients and transfer links are refused; there is no cascading deletion of customers. Client cannot become an agency or manage another level.

Global provisioning maintains `fn_create_tenant_with_owner` and its assignee/invite flow. Delegated creation shares the normal field schema and tables, but has its own RPC: calling the global function with a borrowed identity would give undue authority and leave permanent membership. Delegated creation does not issue an invitation.

## Commercial agreement

With billing turned off, the quota authorizes creation. With billing turned on, the platform needs to check “Include clients in the agency’s commercial agreement”. This allows you to create within the quota without an individual subscription and without a public registration trial. The agency does not choose exemption via API or form.

Price, percentage and transfer are negotiated separately at this stage. The feature does not calculate commission or automatically charge per customer. Unchecking inclusion prevents new creations with active billing; does not invent debt or modify existing contracts.

## Self-host and migrations

Agency migrations have a header `-- manifest:` and appendices in the baseline. On incorporation, they were renumbered by the maintainer's allocator to 9373–9378, and 9379 puts everything behind the module. The migrations already applied in the test Supabase remained intact in the main tree. There was no change in VPS or use of Docker.

## Proofs and pending issues

Local measurement on 11/04/2026, without Docker and without production change:

- `tests/invariants/agencias.test.ts`: 19 cases approved in the authorized test Supabase and again in a disposable bench installed by the final baseline. They include concurrency on two connections, read/write isolation, quota, suspension, revocation, expired Auth session, hierarchy, memberships, callbacks and direct binding. Fixtures are reverted or removed by their own UUIDs.
- Final Baseline installed on an empty bench, reapplied and exercised by the 19 cases: approved. Bootstrap uses the `scripts/test-db.sh` stubs; This does not equate to the entire VPS kit or the official `test:db`/`test:db:update` suite.
- Upstream baseline update with legacy data and preservation of organizations, contact and link: approved before the last Auth session validation adjustment. The reapplication of the final baseline was also approved on an existing disposable bench.
- Journey in real browser against the local server and Supabase test: enable agency, create client, open, return, open again, disable on the platform, refuse the open session and return: approved. The four captures remain local; they must not publish the brand of the installation with the contribution.
- `tests/e2e/agencies-organizations.spec.ts` records the journey to the official environment and is in the E2E matrix. This official spec has not yet been run in the full fresh Supabase Auth/Storage environment; the local test above used a separate script.
- TypeScript and production build of the final code: approved. Lint of contribution files, `lint:channels` and `lint:role-rank`: approved.
- Final focused battery: 100 approved cases in 13 files, covering schema, delegated effects, authorization short cache invalidation, auditing, navigation, idempotence, UUID, baseline and E2E spec coverage.
- The full execution of units ended with 2,803 files approved, 46 rejected and one ignored (30,420 cases approved and 201 rejected, before focused corrections). Therefore it does not constitute a green gate. Logged failures in shell scripts, paths and other fences in Windows. The contribution failures detected in baseline order, audit UUID expression and `randomId()` have been fixed and the corresponding tests have passed. The catalog contract (the agency door does not belong to the common menu) and the idempotence record of the new route were also updated; 25 cases from the two interface files and 21 cases from the border registry passed after these adjustments. Do not attribute all other failures to the environment without confirming individually.

`vitest.agencies.config.ts` allows you to run only this suite with `AGENCIA_TEST_DB_URL`; the credential must come from the environment, never from a versioned file or from the output of a command. No secret values make up this contribution.

The schema types were generated with the official `@supabase/postgres-meta` against a disposable database created by the final baseline; the file preserves the contracts already present in `main` and only incorporates the tables and functions of this delivery. Still pending to close the maintainer's full rule: run the E2E spec in the official environment with local Supabase and check collisions against open PRs immediately before publishing. The equivalent journey has been proven in a real browser against the test Supabase, but does not replace the CI's mandatory E2E check. There is no published PR. Visual Studio independent changes to the main tree do not integrate agency contributions.

## Living System Checklist

- Input: global configuration via the form and `CardDeAgencia`.
- Output: creation via `/api/v1/agencia/clientes` and normal client operation.
- Registration: `audit()` with shares `agency.client_created`, `agency.session_started`, `agency.session_ended`; configuration uses `org.updated`.
- Surface: list of customers and existing audit at `/app/audit`.
- Port: `TenantSwitcher` and catalog card in Settings.
- Next step: quota reached advises asking for an increase; error allows you to try again with an idempotent key.
- Configuration: enablement, limit and commercial agreement in global administration.
- AI/human continuity: Delegation does not create AI automation or change existing flows.
- Return: error does not create partial client; Invalid session loses access and offers exit.
- Map: `docs/architecture/organizations-agencies.architecture.json`.
