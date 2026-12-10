---
name: deskcomm-extension
description: 'Guide to creating a DeskcommCRM extension — a declarative package — instead of opening a core PR. ALWAYS use when someone wants to create an extension, plugin, module, theme, or niche integration (barber shop ledger, commission, loyalty, clinic workflow, a field for one use case), asks "is this core or an extension?", "how do I publish to the catalog?", "can I add a screen for my industry?", or triage asks them to turn a niche PR into an extension. Provides routing criteria, the package contract field by field with a valid example, what extensions CANNOT do today (no code, tables, screens, menus, or AI tools), and the submission process with human review.'
metadata:
  publico: niche contributor, agency, package author
  lei: docs/doctrine/extensoes.md
---

# Create a DeskcommCRM extension

Someone arrives with a niche idea — a barber shop ledger, sales commission, or a clinic
follow-up workflow — and the instinct is to open a core PR adding a field, a tab, or a rule. The
core must remain useful with **zero** extensions: that keeps the product generic while niches get
room to grow. This guide is for people referred here by triage and for anyone who already knows
they want to create a package.

The doctrine is [`docs/doctrine/extensoes.md`](../../../docs/doctrine/extensoes.md). The current
contract is defined in `lib/extensions/manifest.ts` and `lib/extensions/capacidades.ts`. If this
guide and the code disagree, the code is correct — and every number here comes with the command
that verifies it.

## How to work

- **Classify first, then explain.** Half of requests labeled "extension" are core; the other
  half are workflows the current format cannot build. Asking someone to write a package that
  cannot exist is worse than giving an uncomfortable answer.
- **Do not advertise what does not exist.** There is no SDK, third-party code execution, public
  marketplace, reviews, or download counter. Doctrine prohibits promising these before there is
  evidence (non-negotiable 11), especially to someone about to invest a week.
- **Measure from the source.** Limits, vocabulary, and host version come from `lib/extensions/`,
  never from memory.
- **Preserve the contributor's work.** "This does not fit today" must include what to do with work
  already completed.

## Step 1 — is this core or an extension?

The deciding question is not "will many people use this?":

> **If no organization on this installation activates this, does ordinary operation remain complete?**

**Yes** → it may be an extension. **No**, because identity, authorization, isolation, auditing,
contracts, or the delivery chain depend on it → it belongs in the core.

| Core | Extension |
|---|---|
| contacts, conversations, pipelines, calendar | ledger, commission, loyalty |
| roles, permissions, organization isolation | visual theme, sales-method playbook |
| auditing, receipts, delivery chain, opt-out | integration with a niche-specific ERP |
| finance: accounts, payment methods, chart of accounts, one-off entry (**owner decision**, not inference) | features built **on top of** finance |
| fixing behavior already shipped | an additional workflow that no one has to enable |

More examples for both sides, the "both" destination, and what to do when the criteria point to an
extension but the tool does not yet exist:
[`references/decidir-nucleo-ou-extensao.md`](references/decidir-nucleo-ou-extensao.md).

## Step 2 — what an extension can do today

**What it does:** publishes up to 4 **guide cards** in the CRM hub. Each card has a title,
description, text blocks, and **one button**, which opens a screen the CRM already has. The
installation administrator admits the catalog and installs the package; the organization
administrator activates and configures it (density and whether to show descriptions); users read
and click within their existing access. Six screens are available: Tasks, Conversations, Pipeline,
Contacts, Calendar, and Radar.

**What it cannot do — none of these are merely "not implemented yet":**

| Not available | Why |
|---|---|
| **Code.** The package is JSON; no JavaScript, SQL, shell, or expressions | there is no isolated executor; that decision requires evidence and has not been made |
| **Tables or any package-owned data** (`data` accepts only `{"mode":"none"}`) | native modules with tables are covered by ADR-0002, **accepted on 2026-09-17 and not implemented** |
| **Screens, routes, or menu items** | same ADR-0002 |
| **AI agent tools, instructions, or prompts** | explicitly rejected in ADR-0003: the instruction engine follows session content, and letting a package choose the path would let it read data it does not own |
| **Arbitrary URLs** (`href`, prefix, custom destination) | could reach screens where the installation stores secrets, even with all tests passing. Rejected **permanently** |
| **Images, screenshots, or URLs** of any kind | a clickable address in a third-party package is a deception vector; icons come from a list of three |
| **Read CRM data** — tasks, conversations, contacts | a capability opens an existing core entry point with the usual authorization; it does not grant read access |
| **Depend on another extension** | `dependencies` must be `[]` |
| **Marketplace, reviews, download counts, telemetry** | these do not exist, and doctrine prohibits advertising them before evidence exists |

If your idea requires anything in this table, **stop here** and go to Step 6.

## Step 3 — write the package

Start with the valid example: [`references/pacote-de-exemplo.json`](references/pacote-de-exemplo.json)
— a clinic playbook with two cards that uses **two** entry points (Conversations and Calendar).
Copy it, replace the text and slugs, then validate.

The skeleton, with the requirements for each field:

```json
{
  "format_version": 1, "profile": "declarative",
  "publisher": "slug-minusculo", "name": "slug-minusculo", "version": "1.0.0", "license": "MIT",
  "host_api": { "min": 2, "max": 2 },
  "permissions": ["navigation.inbox", "navigation.agenda"],
  "dependencies": [], "data": { "mode": "none" },
  "display": { "title": {…}, "summary": {…}, "category": "service", "icon": "ListChecks" },
  "configuration": { "density": "comfortable", "show_description": true },
  "contributions": { "crm_cards": [ { "id": "…", "action": { "capability": "inbox.open" } } ] }
}
```

The three most common reasons a package is rejected:

1. **An unknown key rejects the entire package.** Authorship, website, tags, and images do **not**
   belong in the manifest — they are catalog metadata, the artifact that undergoes review
   (ADR-0003, D3).
2. **Every capability used must be covered by a declared permission.** Using `inbox.open` without
   declaring `navigation.inbox` is rejected during installation, activation, and rendering: the
   permission list is what the screen shows **before** anyone accepts the extension.
3. **`host_api` is the compatibility range you guarantee.** A package using the new entry points declares `min` 2.
   Check the host: `grep -n "HOST_API_VERSION =" lib/extensions/manifest.ts`.

For field-by-field requirements, limits, and localized text format, see
[`references/contrato-do-pacote.md`](references/contrato-do-pacote.md). For an annotated example
explaining what is your choice and what is required, see
[`references/exemplo-comentado.md`](references/exemplo-comentado.md). If the parser rejects a
package without explaining why, see [`references/erros-do-pacote.md`](references/erros-do-pacote.md).

## Step 4 — validate before submitting

```bash
bash .agents/skills/deskcomm-extension/scripts/validate-package.sh caminho/do/pacote.json
```

Runs the host's `parseManifest()` and `checkCompatibility()` — not a copy of the rules — and, if
the package passes, prints the catalog entry with `sha256` and `byte_length` calculated from its
bytes. Exits with 1 when rejected.

Passing this check is the minimum: the schema does not judge whether a card is useful enough to
install. The next steps — a local test catalog and UI proof — are in
[`references/testar-local.md`](references/testar-local.md), including the measured caveat about the
test lab, which carries its own copy of the rules and may lag behind the contract.

## Step 5 — submit

Submit by **pull request**, with human review. Merging does not publish: automated validation and
review appropriate to the package profile **must happen before** publication, and a green test is
not an endorsement.

In the PR body, include: what the extension does in two sentences, its niche, which entry points it
opens and why, validator output (command and result, not a conclusion), the declared destination —
"extension," with the rationale from the root question (Definition of Done item 18) — and what you
**did not** measure. This repository's PR process (branch, identity, `.changes/` fragment) is in
the `deskcomm-contribute` skill; load it before opening the PR.

What review checks, in order, and what happens after publication (no source can silently disable
an extension on a VPS): [`references/enviar-e-revisao.md`](references/enviar-e-revisao.md).

**Using it on your own installation requires nobody's permission** — your package, your catalog,
admitted through the UI. A PR is only needed to join the official catalog.

## Step 6 — my use case does not fit the format

This applies to most good ideas, and an honest answer is more useful than a pleasant redirect. In order:

1. **Does it need to store data, have its own screen, or appear in the menu?** The path is a native
   module under [ADR-0002](../../../docs/adr/0002-tabelas-de-modulo-num-banco-so.md) — tables created by a
   provisioning function when the module is installed on the instance. It was **accepted on
   2026-09-17 and has not yet been implemented**. There is no date, and this guide will not invent one.
2. **Is part of your work generic and already used by the core?** That part can follow the normal
   PR path, separately from the rest.
3. **Is the remaining work content** — guidance, a playbook, a sequence of steps? That **can** be
   packaged today. Return to Step 3.
4. **None of these?** Open an issue describing the full journey and what data it needs to store.
   The doctrine is explicit: while the platform is being built, "extension" is a destination, not a
   requirement to use a tool that does not yet exist — preserve the work and record the dependency.

## What you must never do

- Promise an SDK, code execution, public marketplace, reviews, or downloads — not even "coming soon."
- Invent a package directory in the repository: where the catalog lives has not been decided
  (ADR-0003, "what this ADR does not decide").
- Suggest that a contributor extend the declarative profile internally to fit their use case.
  Anyone proposing an item from the "not yet available" column must follow the "what evidence is
  required first" column.
- Recommend extracting an already-shipped core feature because "it should be an extension": that
  requires demonstrated equivalence and an explicit migration.
- Accept a `publisher` that resembles someone else's brand, or text describing an extension that
  the package does not provide.
