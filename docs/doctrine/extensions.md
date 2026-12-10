# Extensions Doctrine

> Rules for what belongs in the DeskcommCRM **core** or an installable **extension**, and
> about what an extension can or cannot do within an installation. Complements
> [`sistema-vivo.md`](./sistema-vivo.md) (every component has input, output, logging and a feedback loop)
> and [`packaging.md`](./packaging.md) (nothing builds on the customer's VPS). Tied to item 18 of the
> Definition of Done (`CLAUDE.md`).

This is the **law**. The decisions and what was refused live in the decision documents:

| If you want… | Go to |
|---|---|
| the approved core × extension criteria and the design of the entire program | `Decisão Implementações/PROG-017 — Extensões — arquitetura e contratos.md` (internal decision document, outside this repository; what applies to PR is in this doctrine) |
| publication policies, incidents and metrics (Rafael approved A in all three) | `Decisão Implementações/DEC-004 — Extensões — publicação, incidentes e métricas.md` (internal document; the three policies are in non-negotiable 13) |
| the contract that exists today (package, catalog, RPCs, HTTP ports, versions) | [`../specs/extensoes-declarativas-v1.md`](../specs/extensoes-declarativas-v1.md) |
| determine the destination of a contributor PR | [`../../triage/TRIAGE.md`](../../triage/TRIAGE.md), section 2-bis |
| the map of parts and edges | [`../architecture/extensoes-declarativas.architecture.json`](../architecture/extensoes-declarativas.architecture.json) |

---

## The root principle

The question is not *"does this serve a lot of people?"*. Being useful to various sectors is a sign of reuse, not
an obligation to keep it enabled for everyone. The question is:

> **"If no organization on this installation activates this, will common operation continue in one piece?"**

If yes, the feature may be an extension. If not, because identity, authorization, isolation, auditing,
contracts or the shipping chain depend on it, it is core. **The core remains useful with zero
extensions**, and this is what keeps the product generic while niches gain space.

## Classification criteria

| Destination | What supports the classification |
|---|---|
| **Core** | Common operation or shared guarantees: contacts, conversations, pipelines, identity, authorization, audit trail, AI infrastructure, sending chain. Fixes to already shipped behavior stay in the responsible component. |
| **Extension** | Additional journey, appearance, integration or niche specialization, with its own configuration, data and maintenance, whose absence does not compromise common operation. Examples: tabs, commissions, loyalty, themes. **"Finance" does not have a single destination:** cash management (accounts, payment methods, chart of accounts, standalone entries) is CORE by decision of the product owner — option (d) of doc 18 — and the features built on top of it become extensions. |
| **Both** | A generic integration point in the core and an extension that consumes it. The point is added only with a **real consumer, a contract and proof on both sides**; there is no inventory of hypothetical hooks. |
| **Infrastructure/documentation** | A change to the build, CI, installation kit, internal tools or documentation, including fixes to those components (a failing `update.sh` is infrastructure). A product behavior fix belongs with the component it fixes: core or extension. State which surface it protects. |

Every PR that changes behavior states the destination and reason (DoD 18; triage applies the same criteria
in section 2-bis). While the platform is in
construction, "extension" is a destination, not a requirement to use a tool that does not yet exist:
preserve the contributor's work and record the dependency.

---

## The non-negotiables

1. **Zero extensions is a first-class state.** No screens, routes, or core flows can
   require an active extension. Turning off or removing an extension never takes down a
   core journey. *Where this is visible today:* the CRM hub (`app/app/crm/page.tsx`) remains useful when reading
   extensions fails, and no Task files import extensions code. It is evidence of
   structure, not a journey: no on-screen test creates a task in an organization without extensions.

2. **An extension requests capabilities; it neither imports internal code nor reads the database.** The contract is a
   named, stable action from a **closed list** published by the host, revalidated on the server on every
   use. The current entry points are not listed in prose, which goes stale:
   `grep -n 'EXTENSION_CAPABILITIES' -A10 lib/extensions/capabilities.ts`. The criteria for a
   new entry point are written there: an OPERATIONAL screen, subject to the user's usual authorization — configuration,
   credentials, billing, webhooks and administration are excluded. The package does not receive
   a Supabase client, environment variables, shell, JavaScript, SQL or CRM data. A capability
   only opens an existing core entry point, with its usual authorization.
   **Amendment of [ADR-0005](../adr/0005-plataforma-de-modulos-de-terceiro.md) (accepted on 10/14/2026),
   for declared data only:** a package with the `data` profile may **declare** objects and fields from a
   closed vocabulary, and the **host** compiles the tables. Still no SQL, raw table names or
   database access; module data is read and written only through host routes.

3. **Installing is not authorizing.** Installing an extension does not grant authority to send a message,
   move money, change permissions or reach another organization. Every framework write
   uses a `service_role` RPC that revalidates the **current** actor, organization and role in the database; none
   of these comes from the HTTP body. The only cross-organization read, the count of active
   organizations per installation, also checks the actor in the database and returns only numbers. Reading a
   receipt by the platform is limited to receipts from the platform and those from the active organization.

4. **The instance decides the package; the organization decides the use.** Catalog admission, installation,
   updates, undo and removal belong to the installation administrator (platform, scope `full`, outside
   support sessions, and with two-step verification when the platform policy
   requires it or the person already has an enrolled factor). Activation and configuration belong to the administrator
   of the organization. The platform **does not reactivate** a decision that belongs to the organization: after a
   reinstallation, each organization activates again.

5. **Every operation has a durable receipt and an on-screen outcome.** Requests carry an idempotency key;
   an identical retry returns the same receipt, and reusing the key for another request is a conflict. Every
   preparation has an on-screen outcome: failure, invalidation by a new catalog, resumption by the requester and
cancellation by any installation administrator. The RPC reports whether
   the call transitioned (`applied_now`), and the audit records only in this case.

6. **Every pointer change requires the revision the screen saw as a precondition.** Update, swap, undo,
   remove and reinstall receive the displayed installation revision; a mismatch is rejected and reloads the screen. A
   stale tab never downgrades a version or silently undoes a removal.

6-bis. **A new version does not change the set of entry points.** With only one permission, changing the
   set was impossible by construction. With the closed list (ADR-0003), it became
   possible — and is **refused**: upgrade or rollback to a version with another set
   returns `extension_permissions_changed` (migration 0282, at `fn_extensions_finish_install`
   and `fn_extensions_revert_install`). Without this, 1.1 would open entry points that nobody in the
   organization reviewed, bypassing the list that the screen exists to display.
   Anyone who needs another set publishes another extension.

7. **Removing is logical and preserves data; deleting is another action.** Disabling preserves the configuration.
   Remove from installation disconnects active links, marks the reason, and retains receipts, artifacts, and
   configuration. Deleting data from an extension, when there is extension data, is a separate action,
   with explicit consequence and the LGPD rules of the domain.

8. **Installed extensions do not depend on the catalog.** Artifacts, contracts, configuration and admission are in the
   local database. A catalog outage only prevents new downloads; undoing the last swap works
   without it. Manual catalog admission **is not TUF**, and we do not invent our own cryptographic
   protocol: public distribution awaits the maintained verifier described in PROG-017 §11.

9. **The extension schema follows the migrations doctrine.** Versioned migration + identical appendix in
   `baseline.sql` + `-- manifest:` in `.sql`; `revoke execute … from public, anon`; vocabulary with CHECK has a pair
   at `tests/invariants/vocabulary-database-x-typescript.test.ts`. Instance tables are
   inaccessible to `anon`/`authenticated`; organization reads go through RLS.
   **Official module with data does not put the tables in the baseline for everyone** ([ADR-0002](../adr/0002-tabelas-de-modulo-num-banco-so.md),
   accepted on 09/17/2026): one database and the `public` schema; tables are created by a fixed
   module-provisioning function — no parameters, executable only by `service_role`, delivered through
   the usual triple — when the module is **installed on the instance**, never when activated by an
   organization. In the same transaction, the function applies every protection required for an
   organization table; reapplication on updates is explicit and fails loudly; anonymization, export and scans
   reach the module tables. Third-party packages still do not include SQL.
   **Third party profile `data`** ([ADR-0005](../adr/0005-plataforma-de-modulos-de-terceiro.md) D3):
   tables are not created by the module provisioner, but by **one** fixed host function,
   `fn_modulo_dados_compilar(p_artifact_id uuid)` (migration 0611), which reads the admitted artifact. It
   was delivered through the usual triple; the tables it creates **do not** enter the baseline. What it does not yet
   cover — LGPD, reapplication on updates, scans — is in the *Implementation status* section of the
   ADR, as open debt rather than an exception.

10. **Publishing waits for the system; removal does not.** Prepare, finish and undo refuse while
    a core update was `dispatched` less than 15 minutes ago (`RUN_STALE_AFTER_MS`). Removal does not
    consult the core. A core update refuses while an extension is being prepared.

11. **Do not advertise what does not exist.** Calling a folder "plugin" does not make it an extension: a
    candidate needs installation, permissions, compatibility, update, deactivation and
    data preservation. Screens, README or changelog must not promise an SDK, isolated code execution,
a public marketplace or reviews before they are proved.

12. **An already distributed feature is not extracted from the core without equivalence and migration.** Classifying something
    as "would be an extension" does not authorize removing it, disabling it en masse or changing what a customer
    already uses. Extraction requires demonstrated equivalent behavior and explicit migration.

13. **The three policies approved in DEC-004 apply to the entire program.**
    - **The official catalog is reviewed.** Any creator may submit; automated validation and review
      proportional to the profile precede publication. A passing test is not an endorsement, and an alternative catalog
      does not receive the official seal.
    - **A warning about an installed version leaves the decision local.** No source may disable, pause or
      silently change an extension on a VPS. Automatic suspension exists only as a local policy
      previously authorized by the administrator, reacting only to authenticated communication from a source they
      trust. A catalog announcement is never a command on the host, and an offline catalog alone
      disables nothing.
    - **Metrics start with downloads and ratings.** Any usage telemetry, whether from the VPS or
      from elsewhere, with or without an identifier, requires a separate decision first. The minimum conditions are
      those of PROG-017 §12 and chapter 7 of the living system: specific consent, fields and
      published retention, an on-screen off switch, public aggregation and minimization, and an explicit
      review of the tension with doctrine. A persistent identifier is pseudonymity, not anonymity, and
      does not enter by default. The dashboard says that downloads are not active users, and every metric
      publishes method and limitations.

---

## What exists today and what does not exist yet

| Exists (declarative profile v1) | Does not exist yet | What is required first |
|---|---|---|
| Manually admitted catalog, origin-bound download with SSRF guard | Verified public distribution (TUF) and a reviewed shared catalog | Proof (PROG-017 §11; DEC-004 §1) |
| Strict JSON package with guidance cards and closed list navigation ports (ADR-0003) | Executing third-party code in an isolated executor | Proof: the choice of the executor is based on evidence (PROG-017 §7 and §14) |
| Install, update, swap, undo last swap, remove and reinstall | History of more than one step | Refused in writing in the spec; back through the catalog |
| One version per installation, activation per organization | Version by organization | Refused without proven need (PROG-017 §5) |
| Third-party extension domain data only via profile `data` (wave 1a of [ADR-0005](../adr/0005-plataforma-de-modulos-de-terceiro.md), migration 0611): objects declared, tables compiled by the host, read via the host route and panel in the contact file. Writing, own screens, updating and LGPD not yet — `grep -n 'export type ObjetoDeclarado' -A10 lib/extensions/manifest.ts` | Own extension scheme written by the third party (package SQL: rejected in ADR-0005) | Official native module: migration (with `-- manifest:`) + baseline; optional module tables in a single bank, created when installing the module: [ADR-0002](../adr/0002-tabelas-de-modulo-num-banco-so.md), **accepted on 17/09/2026 and built** — installation and reapplication came in migration 0340 and the first module to use them was `honorarios` (migration 0480); current provisioning companies: `grep -n 'create or replace function public.fn_[a-z_]*_provisionar' supabase/baseline.sql`; third-party extension data: milestone 4 (PROG-017 §8) became ADR-0005, accepted on 10/14/2026 |
| Receipts, audit by organization on removal (less when response is lost and repeat does not reapply), Recent activity | Dependencies between extensions; downloads and reviews | Test (PROG-017 §5 and §12; DEC-004 §3) |
| No extension telemetry | Usage report sent by the VPS | A separate prior decision (DEC-004 §3; PROG-017 §12) |

Whoever proposes an item in the middle column follows the right column and does not expand the declarative profile
implicitly.

## Verification

- Database: `tests/invariants/extensions-declarativas.test.ts` (authority, isolation, idempotence,
precondition, race between activating and removing, coordination with the core), by `pnpm test:db`.
- Service and screen: the tests co-located at `lib/extensions/` and `components/extensions/`, for
  `pnpm test:unit` without a path.
- Screen: `tests/e2e/extensions-declarativas.spec.ts`, `tests/e2e/extensions-recovery.spec.ts` and
`tests/e2e/extensions-version.spec.ts` (J25 and J26 in `docs/testing/user-journey-map.md`).
- Database codes: `lib/extensions/database-errors.test.ts` requires a message and status for every code
that migration raises.
