# ADR-0005 — Third-Party Module Platform: The Host Compiles, Third Parties Declare, Their Code Never Enters the Process

- **Status:** Accepted (2026-10-14, choices accepted as recommended and delegated by the owner) — see *Owner decisions*. The choice-5 address was accepted on 2026-10-26; infrastructure and publication still require proof
- **Date:** proposed on 2026-10-02; accepted on 2026-10-14
- **Context measured at:** `efed1d574` (`main` on 01/10) and across the repository's 1,029 public forks. **Reviewed against `ccbae41fd`** (`main` on 14/10) after work began on wave 1 — see *Implementation status*
- **Doctrine changed:** [`docs/doctrine/extensions.md`](../doctrine/extensions.md) (non-negotiables 2 and 9 amended in the same PR that accepts this ADR; 11 remains unchanged), [ADR-0002](0002-tables-of-module-in-a-database-only.md) (milestone 4 left open by D9), and [ADR-0003](0003-profile-declarative-v2-entry-points-nomeadas-and-showcase.md) (D1 and D5)

> **Timeline, for readers joining now.** This ADR was written on 02/10 and remained open as a
> proposal. On 08/10, before it was accepted, PR #2334 (`40d03e2de`) implemented the first part of
> wave 1, citing the ADR number and decisions D3 and D4. The text below describes **what exists**
> where it has landed on `main` and marks outstanding work as *remaining*.

---

## Context

### The request

A community member proposed a feature like Perfex CRM's: an official entry point for modules
instead of a fork per niche. Today, anyone who needs a version for dentistry, barber shops, real
estate, or delivery copies the entire repository. The request is to keep the core generic and
develop it centrally while independent modules add screens, automations, integrations, and data,
with the option to sell those modules.

On 01/10 (`efed1d574`), the product already had something called "extensions," but those were
**not** modules: a JSON package of up to 64 KiB contributed guide cards and buttons to fixed
destinations. It did not execute code, store data, or have a screen of its own. Since #2334 (08/10),
the `data` profile stores data — the first part of this ADR — and `theme.apply` is also available.
Verify the current vocabulary rather than relying on this paragraph:

```bash
grep -n 'EXTENSION_PERMISSIONS\|EXTENSION_CAPABILITIES' -A16 lib/extensions/capabilities.ts
grep -n "profile:" lib/extensions/manifest.ts
```

### Demand measured in forks (not assumed)

The decision about where to add extension points was not based on intuition. Of the 1,029 forks
listed, 362 received pushes after creation, 360 could be compared with `main`, and 130 were ahead.
Excluding two outliers — a different app and a 49,000-line dump in one commit — left 128 forks
with their own diffs. The results were:

| Metric | Value |
|---|---|
| Diff lines in **new files** | **76%** |
| Lines in existing files | 24% (12.2% in `lib`/`api`/`workers`, 11.8% in UI) |
| Product commits that **change** core behavior | 47.1% |
| …of those, changes that actually require a **module hook** | **8 to 10%** of product commits |
| Forks that added **per-organization** module toggles | ≥ 7 |
| Forks that added billing or plans | ≥ 7 |

The rest of that 47.1% consists of generic core bug fixes (about half of all fixes — a contribution,
not an API use case), screen customizations, or rework the fork created for itself.

Two direct consequences:

1. **The platform should support ADDITIONS first**, which account for three quarters of the lines.
   Hooks in the customer-service hot path would address less than a tenth of demand and are the
   riskiest part. They come later, using the core's existing contract for replaceable points.
2. **The claim that hooks leave forks thousands of commits behind does not hold up.** For forks
   that are ahead, the median time since their last sync is 16 days. The correlation between
   the share of modifications and lag is −0.06 (n=60). The real costs show up in merge work
   (≥101 sync or migration-renumbering commits across 35 forks) and rework.

### Existing components that form the skeleton

ADR-0002's official-module path **is implemented and has real consumers**. It already provides
per-installation registration, locking, idempotent receipts, table protection, and a verification
step that fails visibly. Check the source for the current official modules:

```bash
grep -n 'fn_modulo_instalar\|fn_proteger_modulo_provisionado\|fn_conferir_modulos_instalados' supabase/baseline.sql
grep -n 'slug:' lib/modules/catalog.ts   # a vitrine; quem decide é a provisionadora no banco
```

The lifecycle is not what third parties are missing. The limitation is that the slug still comes
from a TypeScript array compiled into the image, and module SQL is handwritten in the repository.

### Three facts that constrain the design

1. **The app process holds the Postgres OWNER role.** In the three modes the installer sets up
   automatically, the `SUPABASE_DB_URL` given to the app and worker uses the `postgres` role. The
   `supabase/postgres` image catalog (15 and 17) confirms `rolbypassrls`, `rolcreaterole`, ownership
   of the `public` schema and functions, access to `net.http_post`, and the ability to disable
   triggers. For **cloud** Supabase, the default, this is INFERRED from the same image and
   `supautils` configuration. Verify it before basing a decision solely on that inference; the
   conclusion below does not require identical privileges there. The process also holds encryption
   keys and the service key. **Third-party code running inside the process inherits its privileges**,
   and language-level permissions cannot contain it. Check the credential source:

   ```bash
   grep -n "SUPABASE_DB_URL=" hostgator-setup-kit/supabase-provision.sh
   grep -n "SUPABASE_DB_ADMIN_URL" docker-compose.prod.yml   # a admin é esvaziada: cerca a mais, não a que sustenta
   ```
2. **There is one image, and nothing builds on the VPS** (ADR-0001). The Next 16 App Router
   compiles routes and Server Components at build time. There is no drop-in directory mechanism
   like the one in Perfex, which uses interpreted PHP.
3. **A typical VPS has 2 vCPUs and 4 GB**, with the app, worker, and WAHA memory limits totaling
   2,560 MiB. It cannot fit dozens of module containers.

---

## Decisions

### D1 — Three module classes, one contract

The manifest's `profile` field is no longer limited to one value. Each class adds capabilities
and requires stronger evidence:

| Class | What the third party supplies | Where it runs | What it gets |
|---|---|---|---|
| `declarative` (available today) | JSON | nothing executes | cards and buttons to fixed destinations |
| **`data`** (wave 1) | JSON declaring objects, fields, screens, and actions from a catalog | **no third-party code executes**; the host compiles | real tables, list and detail screens, host actions, events, AI tool |
| **`connected`** (wave 2) | JSON + **a service the author hosts** | author's server | the above, plus external integrations, its own credentials, provider webhooks, and custom logic |
| `hosted` (deferred) | JSON + Wasm artifact | our runtime on the VPS | local logic without the author's server |

The `data` class is the main bet because it covers the 76% of additions **without another running
component in production**: no author's server, container, egress, or RAM, and the data stays in
the customer's `pg_dump`.

### D2 — Third-party code never runs in the app or worker process

This is not a style preference; it follows from fact 1 in the context. It rules out `node:vm`,
`isolated-vm`, importing the author's npm module at build time, Module Federation, and loading
a directory of code. The isolation boundary is the **process**: the author's server (`connected`)
or our own runtime without secrets or network access (`hosted`).

### D3 — Module data is DECLARED; the host writes the SQL

The third party declares objects and fields in the manifest's `data` key
(`{"mode":"declarado","objetos":[…]}`). The host reads the already-admitted immutable artifact and
creates the tables inside the installation transaction. The third party never supplies SQL,
raw table names, or DDL.

**How it was implemented (#2334, migration 0611).** The 02/10 proposal said the host would
*generate* a new parameterless provisioning function per module. This ADR adopts what was actually
built: **one fixed function**, `fn_modulo_dados_compilar(p_artifact_id uuid)`, which interprets
the artifact and executes DDL directly without creating functions. It is called only from
`fn_extensions_finish_install`, in the same transaction as the receipt. Its parameter is the ID
of an admitted, immutable, audited row in `extension_artifacts`. The 0611 header explains why
this preserves the safeguards of ADR-0002 D4: the caller chooses an audited artifact, not the
effect; the function constructs every identifier and escapes it with `format(%I)`; and types
come from a closed vocabulary. Verify:

```bash
sed -n '8,13p' supabase/migrations/20261008130000_0611_modulo_de_dados_compilador.sql
grep -n 'fn_modulo_dados_compilar' supabase/baseline.sql
```

Compiler rules and implementation status as of 14/10:

| Rule | Status |
|---|---|
| `security definer` function, executable only by `service_role`, with no caller-supplied SQL | **implemented** (0611; `revoke … from public, anon, authenticated`) |
| Prefixed name: `m_<publicador>_<modulo>_<objeto>`, replacing `-` with `_` in the publisher and module slugs (the object slug is unchanged) | **implemented** |
| Name truncated with a hash suffix to fit 63 bytes (`NAMEDATALEN`), reserved columns rejected, table ownership checked before creation | **remaining** (the 0611 header lists truncation as pending) |
| **Module tables are server-only:** `revoke` from `anon`/`authenticated` **before** `fn_proteger_modulo_provisionado()` | **implemented** — the code cites this rule as "a ordem da ADR-0005 D3" |
| **Composite foreign key scoped to the organization** — FK checks ignore RLS and would otherwise accept IDs from another organization | **implemented** for `contato` (unique index `(organization_id, id)` on `contacts`, created in the schema path) |
| Core entity allowlist: `contato`, `lead`, `conversa`, `compromisso`, `usuario` | only **`contato`** exists; the others are wave 1b. `comanda` is **excluded**: since 0619, it belongs to the optional `financeiro` module, and an FK to it would fail where the module is not installed. If ever added, it would have to depend on that module's installation, following the `to_regclass` pattern in `financial_entries.sale_id` |
| Declared `on delete` behavior | only **`cascata`**; `anula` requires `on delete set null (coluna)` and a dedicated test |
| **`lock_timeout` during compilation**, because the FK to `contacts` takes `SHARE ROW EXCLUSIVE` while ingestion is live | **remaining** |
| **Byte quota enforced atomically on write** (the free Supabase plan provides 500 MB for the entire installation) | **remaining** (no writes yet; see *Implementation status*) |

**Why not a generic `jsonb` store:** ADR-0002 D9 already rejected `jsonb` for financial domains,
and CLAUDE.md lists `jsonb` lock-in as an antipattern. A dental chart, a property with a gallery,
and a fee installment need indexes, foreign keys, transactions, and invariants. Declaring and
compiling the schema delivers both requirements: no third-party SQL and real tables.

**The limit of the declarative vocabulary, documented before it was demonstrated.** ADR-0002 D9
already said that "the declarative vocabulary cannot express the module's PL/pgSQL functions."
That remains true: a business rule such as "pay the installment only once and post it to finance"
is an action, not a field type. In the `data` class, it exists only as an **action from the host
catalog** (see the spec), never as module code.

### D4 — Effective authority is an intersection, revalidated in the transaction that applies the effect

```
declarado no manifesto  ∩  consentido por AQUELA organização  ∩  papel de quem clica
```

Installation grants no authority (non-negotiable 3). A data module currently has only one
permission, `dados.proprios`, shown on the same consent screen as the other permissions
(`lib/extensions/capabilities.ts`). Other grants and the revalidation below belong to waves 1b/2.
The instance admits and installs the package; the organization consents to plainly worded
permissions and can grant less than the manifest requests. When no user initiates the action
(event or cron), authority is capped at the `agent` role. The database revalidates authority in
the same transaction as the effect. Otherwise, a gap opens between check and use, as measured
in the 14/09 test.

A new `module` actor on every write lets the audit trail identify which module acted.

### D5 — The connected module PULLS its token; no secrets travel through a queue

On activation for an organization, the host registers a token for the (installation, organization)
pair and stores its hash in the database. The module **fetches** it by presenting an HMAC of the
installation secret; the token does not travel in an event message. Deactivation or removal
revokes it **in the same transaction**.

The identity of the person viewing the screen is a short-lived JWT signed with the installation
secret. It tells the module who the viewer is; it **never** attributes a module-requested action
to the host. Actions are attributed using the module token and the actual role.

### D6 — Automated checks keep modules out of the customer-service hot path

Ingestion, queue draining, agent turns, and the send chain do not call modules. An AST scan of
those files enforces the rule. The measured reason: the `before_send` chain runs **inside the
per-WhatsApp-number lock**, so every millisecond spent in third-party code would hold up all
sends from that number.

`messages:send` is **out of scope** for waves 1 and 2 because token-based sends do not pass
through `before_send`, so module sends would bypass pacing safeguards. A module can
**suggest a draft** instead.

When policy hooks arrive (the 8–10%), they will reuse the core's existing contract for substitutable
hooks used by Jev: a time limit, a circuit breaker on failure, no thrown errors, a discriminated
result, and a rule against accepting an external answer on its own. Extend the existing contract
rather than inventing another one.

### D7 — UI: one route, one group, and one generic entry per closed registry

*Status on 14/10:* only the panel on the contact detail page exists
(`components/modules/ModuleRecords.tsx`). It shows module records **only when the company has
its own data**. There is no `/app/m/[modulo]`, "Módulos" group, `module_tool`, or `module_action`.

The core's internal registries stay **closed and covered by completeness tests**. Each gets
**one** static, generic entry that dispatches based on what is installed and consented to: an
`/app/m/[modulo]` route, a "Módulos" navigation group, a `module_tool` AI tool, and a
`module_action` automation action. A module is a database row, never code compiled into the image.

For the `data` class, **the host renders** screens from the declaration — list, detail, form,
calendar, board, and gallery — using the product's own components. This preserves white-label
branding by design.

For the `connected` class, the author's UI runs in a **separate-origin iframe with `sandbox`**,
with context passed by origin-checked `postMessage`. Serving the iframe from the core origin
without `CSP:
sandbox` and without stripping session headers is **rejected** (see below): it would risk stored
XSS and session fixation on the same domain as the actual session. Native rendering from a
component catalog, as in Shopify, HubSpot, and Twenty, is an option if the iframe proves
inadequate for white-labeling.

### D8 — Distribution: reviewed catalog, pinned artifacts, never automatic updates

The artifact is pinned by `sha256`; a `connected` module's service address is pinned **in the
reviewed catalog**, not the manifest. Manifests do not carry URLs (ADR-0003 D3: store metadata
belongs in the catalog, not the package). No remote source can disable, pause, or update a module
on a VPS (non-negotiable 13): an announcement is not a command. The operator has a local toggle
to pause all modules.

### D9 — Commerce: authors charge organizations directly; the host is not an intermediary

The reviewed catalog carries a price label and the author's purchase link. For the `connected`
class, authors charge through their own service. A module that refuses service for nonpayment
returns a visible UI status, not a raw error. Signed offline licenses verified by the host make
sense only once the `hosted` class exists; until then, there is nothing to verify locally.

**Relationship to ADR-0004.** The revenue table in ADR-0004 (D1) has three streams, none for
module authors. This decision **declares** that stream rather than introducing it implicitly:
authors charge organizations **outside** the product, through their own service. The host does
not process payments, store the author's billing credentials, or use stream 3's `cobranca_*`
tables, which remain solely for installation owners billing their companies. The two ADRs are
consistent.

License checks **inside** the module, as in Envato/Perfex, can be removed. That is what created
the market for tampered modules. We do not copy that approach.

### D10 — A domain extension point ships with a real consumer

There is no inventory of hypothetical hooks (the doctrine's "Both" criterion). Each new extension
point needs a contract, a consumer, and verification on both sides. The three with documented demand
are **payments and tax** (a community request detailed in
[`docs/research/modules/payments-and-fiscal.md`](../research/modules/payments-and-fiscal.md)),
**prospecting** (#1758), and **calendar** (#1754). In each case, **the extension point is core,
and the provider is a module**.

---

## Explicitly rejected alternatives

| Rejected | Why | Reconsider if |
|---|---|---|
| **Third-party container orchestrated by the host agent** | The agent runs as root in cron and currently receives a single boolean from the app. Changing this to "pull and run image X" is the riskiest change in the design, and the image address would come from the database | never in this form; `hosted` uses **our** runtime and treats the module list as data rather than an image |
| **Author iframe proxied through the core origin** without `CSP: sandbox` | stored XSS and session fixation on the actual session domain | never |
| **Generic `jsonb` store for module data** | ADR-0002 D9 and the `jsonb` lock-in antipattern; niches need foreign keys, indexes, and invariants | never for a financial domain |
| **Package-supplied SQL** | the rationale in ADR-0002 D4 fails if the provisioning function body comes from outside | never |
| **`messages:send` with a module token** | does not pass through `before_send`, so it would bypass pacing safeguards | token-based sending passes through the chain |
| **Address or URL in the manifest** | ADR-0003 D3: the package names it, the host resolves it; the address belongs in the reviewed catalog | never |
| **Using the context JWT to attribute actions** | attribution must come from the module token and actual role, otherwise the UI becomes the authority | never |
| **Package instructions in the agent prompt** | already rejected in ADR-0003: third-party text would gain operator authority | never |
| **Wasm executor in wave 1** | 14/09 testing covered only macOS ARM64; Linux amd64, a real broker, and concurrent load are still untested | after those measurements |
| **Module usage telemetry** | DEC-004 covers only downloads and reviews; a persistent identifier is pseudonymous, not anonymous | after a separate decision |

---

## Implementation status

Measured at `ccbae41fd` (14/10). The 0611 header is **not** the full list of open items: it omits
`lock_timeout` and the quota.

**What exists (wave 1a — #2334, `40d03e2de`, 08/10):**

| Component | Location |
|---|---|
| Manifest with `profile: "data"` and `data: {mode:"declarado", objetos}` (7 types, only `contato`, only `cascata`) | `lib/extensions/manifest.ts` (`ObjetoDeclarado`) |
| `dados.proprios` grant on the consent screen | `lib/extensions/capabilities.ts` |
| Fixed compiler `fn_modulo_dados_compilar(uuid)`, called by `fn_extensions_finish_install` | migration 0611 + appendix in `baseline.sql` |
| Unique index `(organization_id, id)` on `contacts` for the composite foreign key | migration 0611 |
| Read: `GET /api/v1/modulos/{modulo}/{objeto}` | `app/api/v1/modulos/[modulo]/[objeto]/route.ts` |
| Module records panel on the contact detail page | `components/modules/ModuleRecords.tsx` |
| Logical removal that preserves tables (the panel disappears) | extension lifecycle, `fn_extensions_remove_installation` |
| Verification | `tests/invariants/data-compilador-module.test.ts`; `tests/e2e/module-of-data-in-record-of-contact.spec.ts` |

To verify the table against the source:

```bash
git log --format='%h %ad %s' --date=short -- supabase/migrations/20261008130000_0611_modulo_de_dados_compilador.sql
grep -n '^export' 'app/api/v1/modulos/[modulo]/[objeto]/route.ts'
sed -n '15,24p' supabase/migrations/20261008130000_0611_modulo_de_dados_compilador.sql   # o que a 0611 diz que falta
```

**Remaining work (wave 1b):**

- truncate names to 63 bytes with a hash suffix, reserve columns, and check table ownership;
- `lock_timeout` during compilation;
- idempotent recompilation (reinstall or update with a new object or field) and reapplication by hash;
- registration in `modulos_instalados` — data modules **do not appear in `/admin/modulos`** or
  participate in `fn_reaplicar_modulos_instalados` today;
- per-organization toggles (the 0611 header explains why the current boundary is per installation);
- writes (`POST`/`PATCH`/`DELETE`), with `module` actor auditing and a byte quota;
- dedicated screens (list and detail), the `/app/m/[modulo]` route, and the "Módulos" navigation entry;
- types `decimal`, `escolha`, `escolha_multipla`, `arquivo`, `imagem`; entities `lead`, `conversa`,
  `compromisso`, `usuario`; `ao_apagar: anula`;
- **LGPD**: the compiler does not register sections in `modulo_secoes_lgpd`, so personal fields in
  a data module **are not anonymized today** (see item 5 below);
- the artifact limit remains 64 KiB (`packageBytes` in TypeScript and `octet_length` in the database).

---

## Waves

| Wave | Deliverable | Acceptance evidence |
|---|---|---|
| **O0** | fix `fn_extensions_finish_install`, without which no official catalog entry installs | done: invariant failed before the fix, 39 passed afterward |
| **O1a** | first part of `data`: manifest, compiler, reads, contact detail panel, logical removal | **done** (#2334): invariant on real Postgres and UI end-to-end test |
| **O1b** | rest of `data`: the *Remaining work* list above — writes, screens, updates, LGPD, complete vocabulary | **port the professional-fees module to a declared artifact without a core PR** |
| **O2** | `connected`: token retrieval, consent, sandboxed iframe, signed events, `module_tool`, `module_action` | a real payment module with a real receiver, verified through the UI |
| **O3** | cursor-based event delivery, persisted circuit breaker, module health on screen, and notification in Central | take the module down in an end-to-end test and verify customer service still works |
| **O4** | showcase, PR-reviewed catalog, price label, SDK, and authoring guide | an outside third party publishes without our help |
| **O5** | `hosted` class | Linux amd64 test setup and a hostile fixture as acceptance criteria |

O1b's acceptance test is deliberately demanding: **port a module that currently exists as code in
the repository**. An example built specifically for the platform would prove less.

Known gaps were measured against the professional-fees schema (migration 0480). They are recorded
here so the test does not have to "discover" them: **references between the module's own objects**
(installment → contract), **FK to `crm_leads` with `on delete set null`**, **FK to `financial_entries`**,
`numeric` (wave 1b's `decimal`), a **cross-field constraint** (the CHECK for "the template has the
field"), and the **action that pays once and posts to finance** (`fn_honorarios_parcela_pagar`).
Each gap must be covered by the wave 1b vocabulary or a host catalog action, or the acceptance test
must change. Any change to the test must be documented here first.

```bash
grep -n 'references\|constraint\|numeric' supabase/migrations/*_0480_*.sql
```

---

## What must be specified and built before wave 1 closes

These are not implementation details: each changes a guarantee, and the O1 spec addresses them.
Items 2, 3, and 4 **are not yet reflected in the code**: the data module is not registered in
`modulos_instalados` or included in reapplication, and the compiler runs only when installation
finishes. Core updates do not currently invoke it.

1. Expand the scan for **DDL in `security definer`** functions to include `fn_modulo_dados_compilar`.
   The current scan only covers `fn_*_provisionar`, and the compiler does not match that name.
2. **Dispatch reapplication** during updates by the module's source column, not by
    `to_regprocedure`, which does not distinguish official and third-party modules.
3. **Does a suspended third-party module fail a core update?** Choice 2 says **no: suspend the
   module, warn the operator, and continue**. ADR-0002 D6 (0340) still applies to OFFICIAL modules:
   `fn_conferir_modulos_instalados` fails loudly. This **is not hypothetical**: production already
   paid the price of aborting an update, with an OFFICIAL module. In v1.61.0, the `update.sh`
   isolation check built the expected list by reading `baseline.sql` as TEXT. It therefore
   required all eight professional-fees rules, which live **inside the body** of the provisioner
   and exist only after `fn_modulo_instalar`. The update stopped on **every installation without
   the module**: the site returned 503, the run remained `dispatched`, the host agent retried
   every 5 minutes (even undoing a manual rollback), and the maintenance container stayed up
   after the screen said the system was back (issues #1897 and #1878, observed on a real
   installation on 28/09/2026).

   Fixed in PR #1906: the check now requires **only policies whose relation already exists in
   the database**, a more general approach than hunting for `$f$` in the text. The guard is
   `tests/shell/rules-isolamento-without-module.test.sh`. It does **not filter** when the database
   query returns no rows, so it does not silently skip checks.

   Two consequences reinforce this ADR: **(a)** choice 2, accepted on 14/10, explicitly says to
   "suspend third-party modules, warn, and continue," because aborting the update over a module
   took an installation offline and caused automatic retries; **(b)** the principle established
   by #1906 — the kit checks what exists in the database, not what is written in the file —
   becomes a **wave 1 requirement**. No module component can be part of a kit check that reads
   `baseline.sql`. The compiler would multiply that defect by the number of installed modules.
4. **Reapply by artifact hash** so unchanged artifacts do not extend downtime.
5. **LGPD.** The mechanism predates this ADR and has existed since 0485 (28/09): the
   `modulo_secoes_lgpd` table and `trg_lgpd_secoes_de_modulo` trigger (`after update of is_anonymized` on
   `contacts`) redact the sections declared by each module. This follows ADR-0002 D8 without
   rewriting the cascade function. The **compiler still needs to register** sections for
   `pessoal` fields there. Until it does, personal fields in data modules **are not anonymized**,
   an open gap in wave 1. The same work must resolve a naming limit: `modulo_secoes_lgpd.tabela`
   accepts at most 41 characters and no `-` (`^[a-z][a-z0-9_]{1,40}$`), fewer than the 63 characters
   `m_<pub>_<mod>_<obj>` can reach. Either truncate to 41 or widen the CHECK with a migration.

   ```bash
   grep -n 'trg_lgpd_secoes_de_modulo\|tabela text not null check' supabase/baseline.sql
   ```

---

## Owner decisions

On 14/10/2026 the product owner delegated the choices: *"you can follow your recommendations"*.
Each choice below adopts **the recommendation as written**, and nothing beyond it. On 26/10/2026,
the owner again authorized following the recommendations in the open documents; choice 5 records
the recommended subdomain. This settles the address without claiming the service or DNS was
published or assuming any new, unspecified cost.

| # | Choice | Recommendation | Decision |
|---|---|---|---|
| 1 | Does wave 1 deliver `data` (host compiles, no third-party code runs), with `connected` later? | **Yes.** It covers 76% of demand with no RAM or additional running components, and carries the least risk | **Yes.** #2334 already took this approach; acceptance is now written down |
| 2 | Does a suspended third-party module **not** fail a core update (warning only)? | **Yes.** Otherwise a third-party module can leave the customer running an old app on a new database | **Yes.** Not implemented yet (data modules are not included in reapplication); OFFICIAL modules still follow ADR-0002 D6 |
| 3 | Is the **organization** billed by the **author**, without the project acting as an intermediary in wave 2? | **Yes** in wave 2. Act as an intermediary and share revenue only when volume warrants it | **Yes**, as a declared revenue stream outside the product (D9), distinct from the three in ADR-0004 |
| 4 | Does the official catalog accept **data** modules reviewed by PR and marked with a badge? | **Yes**, with review appropriate to the module: the declared schema can be audited by reading it | **Yes.** The mechanism already accepts `data`; the official catalog has not published any, and the badge rule will be written when the first arrives |
| 5 | Public showcase address | **Dedicated subdomain: `extensoes.deskcomm.com.br`.** The choice added to DEC-007 recommended it; the private document is not distributed in this repository | **Accepted on 26/10/2026.** Use `extensoes.deskcomm.com.br` for the independent catalog. The address is settled; publication still depends on verified infrastructure and access. This does not block official modules shipped in the image |

---

## Consequences

- **Installers:** still have one database and no new steps. Installing a `data` module creates
  its tables immediately; installations that skip it do not carry those tables. Wave 1 adds no
  containers.
- **Module authors:** write a declarative file and, for `connected`, an HTTP service in any
  language. They do not need to know Next.js or the core schema, or operate the VPS.
- **Core:** gets one generic entry per closed registry, and the registries stay closed. No core
  screen depends on a module (non-negotiable 1).
- **Doctrine:** non-negotiable 2 is amended **only** for declared data and new UI entry points;
  9 makes an exception for `data`; 11 stays in force, and nothing is announced without evidence.
  The amendments land in the same PR that accepts this ADR.
