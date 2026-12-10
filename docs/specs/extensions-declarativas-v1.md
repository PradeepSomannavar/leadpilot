# Declarative extensions v1 — first integration

Status on 16/Sep/2026: installation, configuration and recovery **implemented and tested on screen** on J25; update, undo the last change and remove **implemented**, with the test on screen in J26 (the result of each round is at the end of PROG-021). Complements PROG-017 and milestone 2 of PROG-018. The architectural authorization and A/A/A responses from DEC-004 remain in effect. Reports [08](../research/extensions/08-integration-bases.md), [09](../research/extensions/09-integration-impactos.md) and [10](../research/extensions/10-integration-risks.md) are the three investigations in this section.


> **Updated by ADR-0003 (18/Sep/2026).** The declarative profile gained a **closed list** of
> ports and permissions, and the store metadata now lives in the catalog. Where does this document still
> says "the capacity `tasks.open`" in the singular, the source is `lib/extensions/capabilities.ts` — and the
> command that reveals it is in the doctrine. The `0282` migration took the change to the bank.

## Journey and limits

A package published **after the build** adds guidance cards in the CRM hub. The person opens the installed guide and their action leads to the existing Tasks. The package does not receive task data, does not execute code and does not condition the availability of Tasks on their activation. The installation administrator admits a revised catalog and installs it; the organization administrator activates and configures; the other roles use the content within the usual access.

This increment delivers initial installation, configuration, deactivation, reactivation, and interrupted staging recovery. Whoever manages the installation also updates or changes the installed version, undoes the last change and removes the extension from the installation ("Versions" section). Physically removing lines does not exist: removing is logical and preserves receipts, artifacts and configuration. Isolated code, dependencies, package domain data, incident notifications, reputation, and public publishing are not offered in this increment.

## Document contract

Strict UTF-8 JSON package, no ZIP, comments, duplicate keys, `__proto__`/`prototype`/`constructor` keys, HTML, script, SQL, CSS, expressions or URLs of assets. Text is rendered as text. The exception that confirms the rule is the theme (`contributions.theme`, PR #2091): it is not CSS, it is a map of color tokens — key from a closed list (`CHAVES_DE_TOKEN_DO_TEMA` in `lib/extensions/theme.ts`) and value in the same shape ruler as the mark (`#rrggbb`, `rgb()`, `rgba()`, `var(--nome)`) —, and the CSS that `/app` injects is assembled by the host from these tokens. Declaring a theme requires `theme.apply` permission. Authority structures are strict; unknown property is error. The host format and API are separate from the public version of the CRM. Localized texts need readable content; NUL and malformed Unicode are rejected before the bank.

```typescript
type LocalizedText = { "pt-BR": string; es?: string };
type ExtensionConfiguration = {
  density: "comfortable" | "compact";
  show_description: boolean;
};
type ExtensionManifest = {
  format_version: 1;
  profile: "declarative";
  publisher: string; // slug ASCII minúsculo, 2–64 caracteres
  name: string; // slug ASCII minúsculo, 2–64 caracteres
  version: string; // SemVer estável x.y.z, inteiros sem zeros à esquerda
  license: "MIT";
  host_api: { min: number; max: number }; // inteiros positivos; host atual = 1
  permissions: ExtensionPermission[]; // lista fechada, não vazia, sem repetição — ADR-0003
  dependencies: [];
  data: { mode: "none" };
  display: {
    title: LocalizedText;
    summary: LocalizedText;
    category: "productivity" | "sales" | "service";
    icon: "ListChecks" | "BookOpen" | "Lightbulb";
  };
  configuration: ExtensionConfiguration; // defaults; sem configuração textual livre
  contributions: {
    crm_cards: Array<{
      id: string; title: LocalizedText; description: LocalizedText;
      icon: "ListChecks" | "BookOpen" | "Lightbulb";
      blocks: Array<{ heading: LocalizedText; body: LocalizedText }>;
      action: { label: LocalizedText; capability: ExtensionCapability }; // ADR-0003
    }>;
    // opcional; exige a permissão `theme.apply` (PR #2091)
    theme?: {
      palette: "sage" | "clay" | "mist" | "plum" | "olive";
      claro: Partial<Record<ChaveDeTokenDoTema, string>>; // o que muda com o tema também vai no escuro
      escuro: Partial<Record<ChaveDeTokenDoTema, string>>;
    };
  };
};
type CatalogEntry = Pick<ExtensionManifest,
  "publisher" | "name" | "version" | "license" | "host_api" | "display" | "permissions"
> & { sha256: string; byte_length: number };
type ExtensionCatalog = {
  format_version: 1;
  origin: string; // origem exata, sem credencial, caminho, query ou fragmento
  revision: number; // inteiro positivo, monotônico por origem admitida
  entries: CatalogEntry[];
};
```

Initial technical parameters, published before testing and subject to measurement: 64 KiB package; catalog 512 KiB; JSON depth 12; nodes JSON 20,000; 32 properties per object; 128 entries per catalogue; 4 cards per pack; 8 blocks per card; titles 100 characters, summaries/descriptions 400, body 2,000; 8 active extensions per organization; 8 catalogs accepted and 128 identities installed/in preparation per instance; package version with up to 64 characters; catalog review between 1 and 999,999,999; download within 15 seconds. No VPS capacity or SLA demonstrated. The byte limit counts the body actually read; the header only anticipates refusal. Compressed shipping is refused in this profile.

A shared function checks compatibility in installation, activation, card/guide reading and action resolution. Rejects API outside of unsupported range, format, profile, capability, or dependency. Revalidating the persisted manifest prevents a CRM upgrade from blindly interpreting a previous contract. Text fallback is pt-BR and is indicated when there is no translation into the chosen language.

## Versions: update, undo last change and remove

The profile is declarative and the configuration follows a host schema, so there is no package domain data to migrate. "Update" is to change the installation artifact pointer; "undo" is to change back. Artifacts remain immutable and are never erased.

**Precondition.** Every pointer change requires `expected_installation_revision`, the revision of the `extension_installations` line that the screen displayed (`null` when the screen saw no line for the identity). The review goes up at every installation and update completion, undo and remove; configuring does not change it, because it is the state of the organization. Divergence is `409 extension_version_changed`, and the screen reloads. The review catches what the artifact comparison doesn't: removing and reinstalling the same version, or going from A to C and back to A.

**Update or change** (including to a minor version) uses the same port as the installation. For an active identity in the same catalog with another version, the receipt is born `update`, with the revision, artifact and source version. Download, validation and completion are those of installation. Organization links do not change: activation, configuration and review remain as they were. The completed receipt saves from/to and how many organizations had the extension active.

**Undo the last exchange** (`POST :id/revert`) exchanges the current artifact with the previous one and is the opposite. It doesn't download anything, so it works with the catalog offline. The history stores **one** step: after 1.0 → 1.1 → 1.2, undoing takes you to 1.1, and 1.0 only goes back through the catalog, if the admitted revision still lists it. Compatibility of the target version is checked before RPC; an incompatible previous leaves the button disabled with the reason.

**Remove from installation** (`POST :id/remove`) writes `removed_at`/`removed_by`, raises the revision and disconnects, in all organizations, only the **active** links, with `deactivated_by_removal_at` and the configuration preserved. No lines are deleted. The installation exits the hub and the guide (the guide responds `410 extension_removed`), and configure refuse with the same code. In the Installed tab, anyone in an organization that used it, including those who also administer the installation, sees the read-only "Removed" card, from the most recent to 128. For those who administer the installation, it appears as "Reinstall" in the catalog WHERE IT WAS INSTALLED FROM, as long as that catalog is supported and lists the identity. If it no longer lists, there is no reinstallation on the screen and the "Removed" card remains. Installing the same identity from another catalog creates another installation, without the links and without the removal mark (installation cannot be migrated between sources). The removal mark on a link only goes away when the organization activates again: an organization that did not reactivate after a reinstallation continues to be counted as "using it" in a subsequent removal. Remove voucher per installation: the same identity supported by another catalog is another installation and remains active. Each disconnected organization receives the action `extension.deactivated_by_removal` in the audit itself (`/app/audit`), distinct from the deactivation that the organization itself carries out, with `metadata.reason = "installation_removed"`. The exception is the non-blocking audit: if the response is lost after the commit and the retry returns false `applied_now`, the receipt and the "Was active until…" card record the removal, and the organizations' audit does not.

**Reinstall** is the installation from the catalog on the removed line, with its revision. Completion clears the removal and the previous and ups the review. The links return **deactivated** and keep the removal mark, where the organization's screen reads "It was active until it was removed...": the platform does not reactivate a decision made by the organization.

**Format 1 rules that version switching depends on:**

1. `contributions.crm_cards[].id` is stable identity across versions. The opening sends `card_id`, and the route rejects with `409 extension_card_unavailable` the card that the current version does not have.
2. `configuration` defaults from a new version do not reach organizations that have already configured.
3. Exiting the catalog does not revoke the installation or prevent undoing it; confirmation notifies you. Remove is the tool to remove a bad version.
4. The same version with a different digest is a conflict (`extension_version_conflict`) against the current artifact, the previous one and the one with the removed line.

**Readings between organizations.** Reading a receipt by whoever manages the installation is limited to receipts from the platform and those from the active organization. `fn_extensions_installation_counts(p_actor)` checks in the database, such as the functions they write, that the actor manages the installation, and returns, per installation, how many organizations have the extension active and how many were disconnected due to removal and have not yet been reactivated. It is a declared exception to the "service role filters `organization_id`" rule: reading crosses organizations, and therefore only returns numbers, never ids, and only to those who manage the installation.

**Refused in writing:** audit by organization in updating and undoing (no organization lines change; the current version appears on the card and in the guide header, and the instance audit records the act with the count of active organizations, except when the response is lost and the repetition returns false `applied_now`: then only the receipt records it); history of more than one step; treat catalog exit as revocation; exchange without precondition; migrate installation, with its links, between origins; version by organization; remove with preparation of the same identity in progress (cancel beforehand); organization admin undoing or removing; active notice to organizations (banner, email). Changing permissions between versions **is refused** since ADR-0003 and migration 0282: complete update and undo return `extension_permissions_changed`. (This paragraph said that the exchange was "impossible because admission forces `[\"navigation.tasks\"]`" — the premise won when the contract started to admit the closed list, and the refusal it promised was built along with it.)

## Trust and download

The pilot uses **manually admitted immutable catalog**: the owner of the installation provides on the screen a catalog file obtained from a source he already trusts, outside the remote response to be verified. The screen explains this origin. The host records actor, instant, source, revision, and SHA-256 of the supplied bytes. Copying the hash from the server itself does not prove authorship. Lower review or same review with different content is rejected. Admitting a new revision invalidates old preparations; Installations already completed remain local.

It is a restricted implementation of the point of admission, **not TUF**. Does not provide automatic authenticated discovery, expiration, delegated key rotation, or offline revocation awareness. The public marketplace remains conditional on the maintained verifier and trust operation described in PROG-017 §11. There will be no cryptographic protocol of its own. The stable output of the trustpoint is identity, version, size, digest, and admit evidence; storage, download and activation do not depend on the mechanism that produced it.

The UI asks for installation by catalog/publisher/name/version. The server only builds `/packages/<sha256>.json` on the supported source. Does not accept browser bundle URL. Valid HTTPS/certificate, no redirects, cookies or credentials. DNS is resolved and the admitted addresses are linked to the real connection, preserving Host/SNI; special addresses IPv4/IPv6 are rejected. Do not copy the rebinding window from the current webhooks helper.

Lab Exception: `EXTENSIONS_LOCAL_CATALOG_ORIGIN`, optional and empty by default, supports **an exact HTTP origin at 127.0.0.1** only when `NEXT_PUBLIC_APP_URL` is also loopback. Package/tenant-supplied origin never triggers this exception. It must be included in `lib/env.ts` and `.env.example`, without changing the functioning of existing installations.

The test catalog is a separate process, with its own bank SQLite and immutable artifacts; does not use the CRM database. Local publishing and export of the admission file happen via CLI. Its unavailability only prevents new downloads. Next does not need a persistent filesystem, Docker socket, DDL or process executing package code: the documents accepted are in the local CRM database.

## Persistence and authority

Framework tables: `extension_catalogs` (source/current revision/admission), `extension_artifacts` (original UTF-8 document, immutable digest, size, and manifest), `extension_installations` (stable identity and artifact pointer), `organization_extensions` (state/configuration/revision per organization), and `extension_operations` (durable receipt). Installations and artifacts are not copies of skills.

Instance tables are closed to anon/authenticated. Organization links can be read by current member under RLS, without direct INSERT/UPDATE/DELETE. Framework writes are RPCs `service_role` only, revoked from PUBLIC and anon/authenticated, with fixed schema search. In addition to the role/MFA/support HTTP guard, each RPC revalidates the current actor and organization/role in the database. The actor comes from getUser, the canonical resolver organization; Neither is accepted from the HTTP body.

API admission, installation, update, cancellation of preparation, undoing and removal requires platform with scope `full`, lack of support monitoring and session with two-step verification when the platform policy requires it or when the person already has a factor registered. Activation/configuration requires `requireRole("admin")`, with write support guard. In this profile, setting up requires real administrative membership and leaving support monitoring; No new delegated authority is created by callback. Reading/use requires viewer. Each grant of `navigation.*` only opens an existing door; does not create authority over the target screen and does not read it to the package.

Configuration and activation uses expected revision, idempotent key, and transaction with organization lock for the aggregate ceiling. Disabling preserves configuration; reactivating does not replace it with the defaults. Repeating the same key only returns the same receipt if the order is identical. Revision conflict requires reload; do not overwrite a newer edition.

Reading the management/guide/receipt, configuration and opening of Tasks require the HTTP precondition `X-Expected-Organization-Id`, containing the organization presented on the screen. After the guard, the route compares this value with the canonical organization of the session: divergence is `409 extension_context_changed`; missing or invalid format is 400. The header never chooses organization or grants access. This closes the window where another tab changes the cookie between rendering and clicking. The interface invalidates the divergent snapshot and reloads the context; the configuration receipt also returns `organization_id` to check the response.

## Recoverable operation and core update

Preparation records admitted identity and receipt **before** download. Download does not produce domain effects; completion rechecks current admission/bytes/manifest and publishes artifact, pointer, and receipt in the same transaction. Missed response is resolved by reading the receipt. Repeat preparation is safe because only the transactional completion publishes. Retrying the completion compares it to the artifact it published, not the now pointer, so that a later undo does not cause the redo to report package tampering. Every RPC that writes returns `applied_now`, and the audit only writes when it is true.

Receipt types: `catalog_admission`, `install`, `update`, `revert`, `removal`, `configure`; only `configure` belongs to an organization. States: `preparing`, `completed`, `failed`, `cancelled`; only `install` and `update` prepare. Failure holds stable code with text/next step resolved by host, without remote body. An interrupted preparation appears with **Check installation**, **Check update** or **Verify version change** (re-read and resume the same receipt, with the revision that the preparation found) and with **Cancel preparation**, **Cancel update** or **Cancel version change**. Resuming is only for those who requested it, because the bank checks the actor; For other installation administrators, the screen explains this and just offers to cancel. An order canceled by someone else during the download is not announced as a success to the orderer. A receipt of a type or state that this version does not recognize leaves the list with logging, rather than bringing down management; direct reading responds `409 extension_operation_unreadable`. Cancellation is transactional: a late completion cannot publish after it. Do not infer success or failure just by screen timeout.

Before mutation, the browser needs to confirm the persistence of the reconciliation UUID. Each receipt occupies its own key, separated by actor and organization, so that two tabs do not overwrite entire lists. Storage failure blocks sending and provides visible recovery. A 404 without the canonical operation not found JSON error preserves the receipt; a confirmed query resolves it regardless of the recent history window. The initial reading happens after hydration, and storage changes are synchronized between tabs.

Preparation/completion and creation of `system_update_runs` share transactional coordination across the bank. New core update is refused while extension preparation (`install` or `update`); prepare, complete and undo are rejected during update `dispatched` less than 15 minutes, the same rule as `RUN_STALE_AFTER_MS`. An older `dispatched` is, for the app itself, an unknown outcome and does not stop the publication. Removing does not consult the core update: removing only reduces what is active. A framework trigger on the updater's INSERT/transition to dispatched applies the same lock. Cancel/resume prepares exit from wait without unlocking an old run capable of publishing. This coordination covers the updater via the app; external/manual execution of the kit maintains its maintenance responsibility and must be declared as a limit, without announcing global exclusion of processes.

Audit records admit/install/upgrade/undo/remove/configure/deactivate/cancel with IDs/version/revision, without raw package or task data. The receipt is proof of the transaction; fire-and-forget auditing is complementary. The UI shows usage state, source, permissions, and destination. When focusing/reconnecting and after mutation, it re-consults the server; old organization response is discarded. The direct route and action check current status, even with an old page open.

## Interfaces for integration between tasks

Pure module `lib/extensions/manifest.ts`: above types; `parseManifest(bytes)`, `parseCatalog(bytes)`, `checkCompatibility(manifest): { compatible: boolean; reason: string | null }`, `validateArtifact(bytes, entry): Promise<ExtensionManifest>`; `configurationSchema` and `localize(text, locale): {text: string; fallback: boolean}` exported. `lib/extensions/download.ts`: `downloadArtifact(origin, entry, policy): Promise<Uint8Array>`; policy has `localCatalogOrigin` and `appUrl`. Errors typed `lib/extensions/errors.ts`, no raw data in public messages.

RPCs return JSON with post-operation registration; subscriptions:

- `fn_extensions_admit_catalog(p_actor uuid, p_operation uuid, p_snapshot jsonb, p_digest text)`.
- `fn_extensions_prepare_install(p_actor uuid, p_operation uuid, p_catalog uuid, p_publisher text, p_name text, p_version text, p_expected_installation_revision integer)`.
- `fn_extensions_finish_install(p_actor uuid, p_operation uuid, p_manifest jsonb, p_sha256 text, p_byte_length integer, p_document text)`.
- `fn_extensions_fail_install(p_actor uuid, p_operation uuid, p_error_code text)`.
- `fn_extensions_cancel_install(p_actor uuid, p_operation uuid)`.
- `fn_extensions_configure(p_actor uuid, p_organization uuid, p_installation uuid, p_operation uuid, p_expected_revision integer, p_enabled boolean, p_configuration jsonb)`.
- `fn_extensions_revert_install(p_actor uuid, p_operation uuid, p_installation uuid, p_expected_installation_revision integer)`.
- `fn_extensions_remove_installation(p_actor uuid, p_operation uuid, p_installation uuid, p_expected_installation_revision integer)`.
- `fn_extensions_installation_counts(p_actor uuid)`, only numbers per installation (see "Inter-organization readings").

The format of records and SQL codes will be published by the bank implementer before APIs integration. Errors are enumerated codes, never package text; the phrase and status of each one live in `lib/extensions/database-errors.ts`, and a test requires all the code that the migration raises there. The types generated from Supabase come from the applied database, without manual editing.

HTTP ports under `/api/v1/extensions`: GET list; POST `catalogs` admits bytes from file (`application/json`, key at `Idempotency-Key`); POST `install` requests/resumes installation, update, exchange and reinstallation (body with `expected_installation_revision`); GET `operations/:id`; POST `operations/:id/cancel`; PUT `:id/configuration`; GET `:id` read active guide; POST `:id/open` resolves the card capacity by constant host map, after review, status and existence of `card_id`; POST `:id/revert` and POST `:id/remove`, with `Idempotency-Key` and body `{expected_installation_revision}`. Bodies with limits, strict schema and `ok`/`fail`; reading `no-store`.

Management at `/app/extensions`, declared in the canonical navigation catalogue; use in `/app/extensions/[id]`. Active cards enter via typed contribution in NavHub CRM, with links to this generic port. No arbitrary href goes to the shell. Management can be seen by members, but administrative actions appear only to those who can execute them.

## Proof and feedback loop

Parser/hostile network validations; real bank for RLS/RBAC, replay/revision, late cancellation, version conflict and update competition; fresh and reapplied baseline. Real E2E installs published package after build, activates in A without affecting B, configures, uses guide and creates/completes task via existing UI; deactivates, opens old URL, reactivates and checks preservation. J26 upgrades from 1.0.0 to 1.1.0 with A active, undoes with the catalog turned off, rejects the old tab, removes, reinstalls and reactivates. Rehearses invalid/interrupted download, repeat order, catalog disconnected, restart/reconnect, change organization, papers denied, narrow screen, keyboard, brand and Spanish. Capture screenshot/trace and inspect backend.

| Doctrine question | Artifact implemented in this increment |
|---|---|
| Who feeds? | `CatalogAdmission` receives the revised file; the server downloads bytes from the source supported by `downloadArtifact`. |
| Who receives the output? | `NavHub`, `ExtensionGuide` and the named port the card requests, resolved to `lib/extensions/capabilities.ts` for an already existing screen. |
| What record does it issue? | `extension_operations` is the transactional receipt; `audit()` issues `extension.*` shares in `api_audit_log`, as a supplementary registration. |
| Where does the record appear? | `ExtensionOperations` displays receipts in management; the supplemental audit appears at `/admin/audit` for the platform and at `/app/audit` for the organization, where removal leaves `extension.deactivated_by_removal`. |
| Which door do you arrive through? | Entry Extensions in `NAV_CATALOG` of `lib/navigation/catalog.ts`, Organization group › "Your company" (visible to all members; actions for admin only); Active cards also open guides through the CRM hub. |
| What is the next guaranteed step? | Persistent preparation (installation or update) offers resume to anyone who asked and cancel to any installation administrator; failures explain the reason and the new attempt. A faulty version has a way out: undo the last change or remove it from the installation. The guide does not create demand of its own: the task continues in the existing domain and journey. |
| Where is it configured? | `InstalledExtensionCard` allows you to activate, deactivate, change density and description; `fn_extensions_configure` checks paper, organization and review. |
| What is the AI ↔ human continuity? | This profile only displays text and opens an existing screen. Does not create new AI, handoff, dispatch, or authority tools; These integrations belong to the following milestones. |
| What changes when there is an error? | The operation saves failure/cancellation or remains reconcilable; management re-reads the receipt and advises to correct the catalog/file before placing a new order. It does not repeat an uncertain effect or alter another organization. A defective published version is returned via undo, without relying on the catalog, or leaves all organizations via removal; each disconnected organization sees the reason in the audit itself and in the "Was active until…" card. |
| Where is the map? | `docs/architecture/extensions-declarativas.architecture.json` connects intake, download, persistence, configuration, hub, Tasks, receipts and auditing. Your state separates implementation from completed tests. |

These responses identify the implemented code; acceptance of their journeys depends on the evidence recorded in PROG-021.

Implementation references consulted: [jsonc-parser, Microsoft](https://github.com/microsoft/node-jsonc-parser), for scanner/parser with error rejection; [ipaddr.js](https://github.com/whitequark/ipaddr.js), for address classification. Check APIs and installed versions before use. They are auxiliary libraries; do not give confidence to the catalogue.
