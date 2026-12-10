# ADR-0003 — Declarative Profile v2: Named Entry Points and Catalog Store Metadata

- **Status:** accepted by the product owner on 2026-09-17 (answer **C** to choice 4 in
  `DEC-007 — Marketplace — quatro escolhas`)
- **Date:** 2026-09-17
- **Context measured at:** `8ad4e2572` (tip of `origin/main`)
- **Doctrine changed by acceptance:** [`docs/doctrine/extensions.md`](../doctrine/extensions.md) — the row
  "Strict JSON package with guide cards and the `tasks.open` capability" row in the table of what exists
- **Supporting research:** [`docs/research/marketplace/`](../research/marketplace/)

---

## Context

Declarative profile v1 landed on `main` on 2026-09-17 with a complete lifecycle — catalog admission,
installation, organization activation, configuration, updates, rollback, removal, and durable
receipts. What it **carries** is minimal, as direct measurements show:

| Fact | Command that produced it |
|---|---|
| A single permission, declared as a one-element **literal tuple** | `grep -n "permissionsSchema" lib/extensions/manifest.ts` → `z.tuple([z.literal("navigation.tasks")])` |
| A single action capability | `grep -n 'capability' lib/extensions/manifest.ts` → `z.literal("tasks.open")` |
| No package published in the repository | `grep -rl --include='*.json' '"declarative"' . \| wc -l` → `0` |
| The manifest has no authorship, website, tag, or image field | read `ExtensionManifest`, which is `.strict()` |

The product consequence is that **every package is the same package with different text**: a guide
card and a button that opens Tasks. Launching a catalog this way violates non-negotiable 11 by a
different route — not by promising something that does not exist, but by inviting people to create
something that cannot differ from its neighbors.

### The safety lock that must not be lost

Today the package **never supplies an address**. It names an action, and the server maps that name
to a constant destination in code, which the screen independently verifies:

- `app/api/v1/extensions/[id]/open/route.ts:44` — `return ok({ href: "/app/tasks" })`
- `components/extensions/ExtensionGuide.tsx:149` — rejects anything other than that exact value

Three tests cover this behavior (`components/extensions/ExtensionGuide.test.tsx:79,96`,
`lib/extensions/context-routes.test.ts:168`, `tests/e2e/extensions-declarativas.spec.ts:840`). They
assert **today's value**, not the rule. Someone expanding capabilities would update all three in
good faith, and the property would disappear without a failing test — while the lazy alternative
(`href.startsWith("/app/")`) would reach `/app/settings/api-tokens` and `/app/ai/credentials`.

### What the database enforces

Migration `0271` validates the manifest **in the database**, using a closed set:

```
0271:356  not (p_manifest ?& array['format_version',…,'contributions'])
0271:357  p_manifest - array['format_version',…,'contributions'] <> '{}'::jsonb
```

In other words: **every new top-level manifest key requires a migration**. However, the contents of
each key are validated only in TypeScript. This constraint shapes the design below more than any
preference.

---

## Decisions

### D1 — A capability remains a NAME, resolved through a constant server-side map

The vocabulary grows from one item into a **closed list**. The package continues to choose only
from names we publish; it never supplies, composes, or influences an address. The
`capacidade → destino` map is a host-code constant, exhaustive by type.

The **day-to-day work** entry points are included; each still uses the normal authorization of the
person who clicks:

| Capability | Opens |
|---|---|
| `tasks.open` | Tasks (already existed) |
| `inbox.open` | Conversations |
| `kanban.open` | Pipeline |
| `contacts.open` | Contacts |
| `agenda.open` | Calendar |
| `radar.open` | Radar |

**Explicitly excluded:** anything under `/app/settings`, credentials and
AI providers, webhooks, API keys, and the entire installation administration area. The rule is:
an extension guides work; it never takes someone to where secrets are stored.

### D2 — Permissions become a declared set with coverage validation, not a tuple

`permissions` becomes a non-empty, duplicate-free list from a closed enum
(`navigation.tasks`, `navigation.inbox`, …). For compatibility, **every capability used in cards
must be covered by a declared permission** — a package using `inbox.open` without declaring
`navigation.inbox` is rejected at installation, activation, and rendering.

This preserves the principle in non-negotiable 2: an extension **requests** capabilities, and its
requests are visible on screen before anyone accepts.

### D3 — Store metadata belongs in the CATALOG, not the package

The showcase needs to display authorship, project website, and tags. **None of this belongs in the
manifest**, for two reasons:

1. Spec v1 rejects URLs in a package, and rightly so: a clickable address in a third-party package
   rendered on the installer's screen is a deception vector.
2. The manifest is validated against a closed set in the database — every new field requires a migration.

Therefore, store fields belong in `CatalogEntry`, **the artifact we review** before publication.
The package describes what it does; the catalog describes who it belongs to. Authorship is
asserted by the reviewer, not the submitter — exactly the property a catalog needs.

New `CatalogEntry` fields: `publisher_label`, `homepage`, `repository`, `tags[]`, and
`published_at`. They are not part of the byte-for-byte comparison between the package and catalog.

### D4 — Bump `host_api` to 2, and show a warning instead of silently rejecting

`HOST_API_VERSION` becomes 2. V1 packages declare `{min:1,max:1}` and, under the author-declared
compatibility-window semantics, become incompatible — which is **correct**: the author stated the
range they guarantee.

The user-facing result changes. Today, an incompatible active guide disappears from the hub with
only a technical log (`lib/extensions/service.ts:583-592`). This was deliberate — previously, one
problematic guide could break the entire list — but organization **users** only see the card
disappear. The screen will now show a warning with a path to management. The technical log remains.

### D5 — What this expansion does NOT include

| Rejected now | Why | Reconsider if |
|---|---|---|
| **Package-contributed AI agent instructions** | the instruction engine expands references that traverse session content; letting a package choose the path would let it read data it does not own. Two independent investigations found the same risk | if a separate design defines a closed read scope and provides evidence |
| **Arbitrary addresses or any prefix** | could reach secrets while all tests still pass | never |
| **Package-provided images or screenshots** | the spec rejects asset URLs, and the closed icon list serves the catalog | if reviewed assets get their own hosting |
| **Screens, tables, menus, or routes supplied by a package** | this is the native-module milestone, decided in ADR-0002 and not yet implemented | when ADR-0002 is implemented |
| **Download counter in the package or on the VPS** | telemetry requires its own decision (DEC-004 §3); the counter records IP addresses by default | a specific decision defines and publishes fields and retention |

---

## Consequences

- **Installers:** see which entry points the extension will use before accepting it.
- **Creators:** get a vocabulary that allows packages to be meaningfully different.
- **Operators:** a package from an older version no longer disappears silently; the screen explains what happened.
- **Schema:** no migration is needed for D1, D2, or D4 — the database validates top-level keys,
  and no top-level keys are added. D3 does not touch the manifest. **This ADR does not change the schema.**
- **Test suite:** gains the missing guard — a **property test** asserting that no value from the
  manifest reaches the destination, and every destination comes from the constant map.

## What this ADR does not decide

- Catalog content and who reviews each submission (choice 3 in DEC-007, answered **A**).
- Where the public page lives (choice 1, answered **A**; it lives in the website repository).
- The kit command (choice 2, answered **B**), which is an HTTP API client and does not change the contract.
