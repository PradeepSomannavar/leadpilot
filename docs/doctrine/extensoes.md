# Extensions Doctrine

> Law about what goes into the **core** of DeskcommCRM and what goes in as an installable **extension**, and
> about what an extension can or cannot do within an installation. Complements
> [`sistema-vivo.md`](./sistema-vivo.md) (every piece has input, output, registration and feedback loop)
> e [`packaging.md`](./packaging.md) (nothing builds on the customer's VPS). Tied to item 18 of
> Definition of Done (`CLAUDE.md`).

This is the **law**. The decisions and what was refused live in the decision documents:

| If you want… | Go to |
|---|---|
| the approved core × extension criteria and the design of the entire program | `Decisão Implementações/PROG-017 — Extensões — arquitetura e contratos.md` (internal decision document, outside this repository; what applies to PR is in this doctrine) |
| publication policies, incidents and metrics (Rafael approved A in all three) | `Decisão Implementações/DEC-004 — Extensões — publicação, incidentes e métricas.md` (internal document; the three policies are in non-negotiable 13) |
| the contract that exists today (package, catalog, RPCs, HTTP ports, versions) | [`../specs/extensoes-declarativas-v1.md`](../specs/extensoes-declarativas-v1.md) |
| sort the fate of a contributor PR | [`../../triagem/TRIAGEM.md`](../../triagem/TRIAGEM.md), section 2-bis |
| the map of parts and edges | [`../architecture/extensoes-declarativas.architecture.json`](../architecture/extensoes-declarativas.architecture.json) |

---

## The root principle

The question is not *"does this serve a lot of people?"*. Being useful to various sectors is a sign of reuse, not
obligation to stay tuned for everyone. The question is:

> **"If no organization on this installation activates this, will common operation continue in one piece?"**

If yes, the resource may be extension. If not, because identity, authorization, isolation, audit,
contracts or the shipping chain depend on it, it is core. **The core remains useful with zero
extensions**, and this is what keeps the product generic while niches gain space.

## The ruler of destiny

| Destination | What supports the classification |
|---|---|
| **Core** | Common operation or shared assurance: contacts, conversations, funnels, identity, authorization, action trail, AI infrastructure, sending chain. Behavior correction already delivered remains in the responsible component. |
| **Extension** | Additional journey, appearance, integration or niche specialization, with its own configuration, data and maintenance, the absence of which does not compromise common operation. Examples: command, commission, loyalty, themes. **"Financial" is not just a destination:** the cash (accounts, payment methods, chart of accounts, separate entry) is CORE by decision of the product owner — option (d) of doc 18 —, and what becomes an extension is what remains on top of it. |
| **Both** | A generic point in the core and an extension that consumes it. The point only comes with **real consumer, contract and proof on both sides**; there is no inventory of hypothetical hooks. |
| **Infrastructure/documentation** | Change in build, CI, installation kit, internal tool or documentation, including correcting behavior of these components (one `update.sh` that failed is infrastructure). Product behavior correction is at the destination of the component that corrects it: core or extension. State the surface it holds. |

Every PR that changes behavior states the target and reason (DoD 18; triage applies the same ruler
in section 2-bis). While the platform is in
construction, "extension" is destiny, not requirement to use a tool that doesn't yet exist:
preserve the contributor's work and record the dependency.

---

## The non-negotiables

1. **Zero extensions is a first-class state.** No screens, routes, or core flows can
   require an active extension. Turning off or removing an extension never takes down a journey.
   core. *Where you see it today:* the CRM hub (`app/app/crm/page.tsx`) remains useful when reading
   extensions fails, and no Task files import extensions code. It is evidence of
   structure, not a journey: no test on screen creates a task in an organization without extension.

2. **Extension requests capacity; The internal code does not matter nor does the bank read it.** The contract is an action
   named and stable, from a **closed list** that the host publishes, revalidated on the server every
   use. Which doors exist today is not stated in prose, which is aging:
   `grep -n 'EXTENSION_CAPABILITIES' -A10 lib/extensions/capacidades.ts`. The ruler for a door
   new is written there: WORKING screen, subject to normal clicker authorization — configuration,
   credential, billing, webhook and administration are left out. The package does not receive
   client Supabase, environment variable, shell, JavaScript, SQL or CRM data. A capacity
   it only opens a door that the nucleus already has, with its usual authorization.
   **Amendment of [ADR-0005](../adr/0005-plataforma-de-modulos-de-terceiro.md) (accepted on 10/14/2026),
   only for declared data:** the profile package `data` can **declare** objects and fields of a
   closed vocabulary, and the **host** compiles the tables. Still without SQL, without raw table name and
   no access to the bank; what the module stores is read and written only by the host routes.

3. **Installing is not authorizing.** Installing an extension does not grant authority to send a message,
   move money, change permission or reach another organization. All framework writing
   it is RPC `service_role` that revalidates the **current** actor, organization and role in the bank; none
   theirs comes from the HTTP body. The only reading that crosses organizations, the organization count
   active per installation, it also checks the actor in the bank and returns only numbers. Reading a
   receipt by the platform is limited to receipts from the platform and those from the active organization.

4. **The instance decides the package; the organization decides the use.** Admit catalog, install,
   update, undo and remove are up to the installation administrator (platform, scope `full`, outside
   support tracking, and with two-step verification when the platform's policy
   requires or when the person already has a registered factor). Activate and configure are up to the administrator
   of the organization. The platform **does not reactivate** a decision that belongs to the organization: after a
   reinstallation, each organization activates again.

5. **Every operation is a durable receipt with output via the screen.** Request with idempotent key;
   identical repetition returns the same receipt, and the same key with another request is conflict. All
   preparation has output on the screen: failure, invalidation due to new catalogue, resumption by the person who requested it and
cancellation by any facility administrator. The PRC says if
   the call transitioned (`applied_now`), and the audit records only in this case.

6. **Every pointer change requires the precondition of what the screen saw.** Update, change, undo,
   remove and reinstall take the installation revision displayed; divergence refuses and reloads. One
   old tab never downgrades nor undoes a silent removal.

6-bis. **New version does not change the set of ports.** While there was only one permission, the
   exchange was impossible by construction. With the list closed (ADR-0003) it became
   possible — and is **refused**: upgrade or rollback to a version with another set
   returns `extension_permissions_changed` (migration 0282, at `fn_extensions_finish_install`
   and `fn_extensions_revert_install`). Without this, 1.1 would open doors that no one else in the world
   organization reviewed, drilling through the side of the list that the screen exists to show.
   Anyone who needs another set publishes another extension.

7. **Removing is logical and preserves data; deleting is another action.** Disabling preserves the configuration.
   Remove from installation disconnects active links, marks the reason, and retains receipts, artifacts, and
   configuration. Deleting data from an extension, when there is extension data, is a separate action,
   with explicit consequence and the LGPD rules of the domain.

8. **The installed one does not depend on the catalog.** Artifacts, contracts, configuration and admission are in the
   local bank. Catalog down only prevents new downloads; undoing the last swap works
   without him. Manual catalog admission **is not TUF**, and we do not create a cryptographic protocol
   own: public distribution expects the maintained checker described in PROG-017 §11.

9. **Extension Schema follows the migrations doctrine.** Versioned migration + identical appendix in
   `baseline.sql` + `-- manifest:` in `.sql`; `revoke execute … from public, anon`; vocabulary with CHECK has a pair
   at `tests/invariants/vocabulario-banco-x-typescript.test.ts`. Instance tables are
   closed at `anon`/`authenticated`; reading by organization goes through RLS.
   **Official module with data does not put the tables in the baseline for everyone** ([ADR-0002](../adr/0002-tabelas-de-modulo-num-banco-so.md),
   accepted on 09/17/2026): just one bank and the `public` scheme; tables are born by a function
   fixed module provisioner — no parameter, executable only by `service_role`, delivered by
   usual triple — when the module is **installed on the instance**, never upon activation by
   organization. The function applies the protections that every transaction table has to the same transaction.
   organization needs to have; reapplying on updates is explicit and fails loudly; anonymization, export and scans
   reach the module tables. Third party package still does not include SQL.
   **Third party profile `data`** ([ADR-0005](../adr/0005-plataforma-de-modulos-de-terceiro.md) D3):
   the tables are not born from the module's provisioner, but from **a** fixed function of the host,
   `fn_modulo_dados_compilar(p_artifact_id uuid)` (migration 0611), which reads the admitted artifact. She
   entered for the usual triple; the tables it creates **do not** enter the baseline. What has not yet
   reaches — LGPD, reapplication on updates, scans — is in the *Build Status* section of
   ADR, and it is open debt, not an exception.

10. **Publish waits for the system; take does not wait.** Prepare, complete and undo refuse while
    there was a core update `dispatched` less than 15 minutes ago (`RUN_STALE_AFTER_MS`). Remove no
    consult the core. Core update refuses while extension preparation.

11. **Do not advertise what does not exist.** Calling a folder "plugin" does not make it an extension: a
    candidate needs installation, permissions, compatibility, update, deactivation and
    data preservation. Canvas, README or changelog do not promise SDK, isolated code execution,
public marketplace or reviews before their test.

12. **Already distributed resource is not extracted from the core without equivalence and migration.** Classify something
    as "would be extension" does not authorize removing it, disabling it en masse or changing what a client
    already use. Extraction requires demonstrated equivalent behavior and explicit migration.

13. **The three policies approved in DEC-004 apply to the entire program.**
    - **Official catalog is revised.** Any creator can submit; automatic validation and review
      proportional to the profile prior to publication. Green test is not a seal, and alternative catalog
      does not receive the official seal.
    - **Warning about version already installed leaves the decision local.** No source shuts down, pauses or
      silently change an extension on a VPS. Automatic suspension only exists as a local policy
      that the administrator previously authorized, and only reacts to authenticated communication from the source in which he
      trust. A catalog announcement is never a command on the host, and an offline catalog alone is not
      turn off nothing.
    - **Metrics start with downloads and ratings.** Any usage telemetry, whether from the VPS or
      from another point, with or without an identifier, it asks for its own decision first. The minimum conditions are
      those of PROG-017 §12 and chapter 7 of the living system: specific consent, fields and
      published retention, on-screen shutdown, public aggregation and minimization, and review
      explicit tension with doctrine. Persistent identifier is pseudonym, not anonymity, and
      does not enter by default. The dashboard says that downloads are not active users, and every metric
      publishes method and limitations.

---

## What exists today and what does not exist yet

| Exists (declarative profile v1) | Does not exist yet | What do you ask for first |
|---|---|---|
| Manually admitted catalog, download tied to origin with SSRF guard | Verified Public Distribution (TUF) and revised shared catalog | Test (PROG-017 §11; DEC-004 §1) |
| Strict JSON package with guidance cards and closed list navigation ports (ADR-0003) | Executing third-party code in an isolated executor | Proof: the choice of the executor is based on evidence (PROG-017 §7 and §14) |
| Install, update, swap, undo last swap, remove and reinstall | History of more than one step | Refused in writing in the spec; back through the catalog |
| One version per installation, activation per organization | Version by organization | Refused without proven need (PROG-017 §5) |
| Third-party extension domain data only via profile `data` (wave 1a of [ADR-0005](../adr/0005-plataforma-de-modulos-de-terceiro.md), migration 0611): objects declared, tables compiled by the host, read via the host route and panel in the contact file. Writing, own screens, updating and LGPD not yet — `grep -n 'export type ObjetoDeclarado' -A10 lib/extensions/manifest.ts` | Own extension scheme written by the third party (package SQL: rejected in ADR-0005) | Official native module: migration (with `-- manifest:`) + baseline; optional module tables in a single bank, created when installing the module: [ADR-0002](../adr/0002-tabelas-de-modulo-num-banco-so.md), **accepted on 17/09/2026 and built** — installation and reapplication came in migration 0340 and the first module to use them was `honorarios` (migration 0480); current provisioning companies: `grep -n 'create or replace function public.fn_[a-z_]*_provisionar' supabase/baseline.sql`; third-party extension data: milestone 4 (PROG-017 §8) became ADR-0005, accepted on 10/14/2026 |
| Receipts, audit by organization on removal (less when response is lost and repeat does not reapply), Recent activity | Dependencies between extensions; downloads and reviews | Test (PROG-017 §5 and §12; DEC-004 §3) |
| No Extensions Telemetry | Usage report sent by VPS | Own decision before (DEC-004 §3; PROG-017 §12) |

Whoever proposes an item in the middle column follows the right column and does not expand the declarative profile
inside.

## Verification

- Bank: `tests/invariants/extensoes-declarativas.test.ts` (authority, isolation, idempotence,
precondition, race between activating and removing, coordination with the core), by `pnpm test:db`.
- Service and screen: the tests co-located at `lib/extensions/` and `components/extensions/`, for
  `pnpm test:unit` without a path.
- Screen: `tests/e2e/extensoes-declarativas.spec.ts`, `tests/e2e/extensoes-recuperacao.spec.ts` and
`tests/e2e/extensoes-versao.spec.ts` (J25 and J26 in `docs/testing/user-journey-map.md`).
- Bank codes: `lib/extensions/erros-do-banco.test.ts` requires phrase and status for every code
that migration raises.
